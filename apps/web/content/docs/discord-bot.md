---
title: Discord bot
summary: The single gateway process — intents and the session-start budget, channel sync and watching, moderator actions as database rows, the /engineer, /ticket and /e-ticket commands, and building the demo server.
order: 40
---

## Design summary

`apps/bot` is the **only process with a Discord gateway session**. Discord allows one session per token, so it runs as exactly one replica, and every other service that needs Discord to *do* something writes a row and lets the bot carry it out. The bot ingests messages (see [Live streaming](/docs/streaming)), runs the analyzer (see [Analysis pipeline](/docs/analysis)), executes moderator actions requested from the dashboard, and handles the `/engineer` slash command.

## 1. Connecting

The client asks for five intents ([[apps/bot/src/index.ts#GatewayIntentBits.Guilds,|intents]]): Guilds, GuildMessages, GuildModeration (unbans), **MessageContent** and **GuildMembers**. The last two are privileged: they must be switched on for the *main bot's* application in the developer portal. Without Message Content, messages arrive with empty text. Partials for messages and channels let the bot receive edits and deletes for messages sent before it started.

### The session-start budget

Every login spends one of Discord's roughly 1,000 daily session starts. An early version crash-looped on a misconfigured intent, the platform restarted it each time, and the bot burned the day's allowance and was locked out for 24 hours. Two defenses now exist:

- [[apps/bot/src/index.ts#async function loginWithBackoff|loginWithBackoff()]] retries **in-process** with exponential backoff (30 s doubling to 15 min). It recognizes "disallowed intents" and prints exactly what to toggle, and on "Not enough sessions remaining" waits until the reset time Discord reports.
- The Railway restart policy is bounded: `ON_FAILURE`, 10 retries ([[.railway/railway.ts#Bounded: an unbounded restart loop|railway.ts]]).

## 2. What gets watched

[[apps/bot/src/index.ts#function isWatchable|isWatchable()]] accepts text and announcement channels the bot can view and read history in, optionally narrowed by `WATCH_CHANNEL_IDS`, and always excludes the staff `#talk-to-engineer` channel. [[apps/bot/src/index.ts#async function syncChannels(guild: Guild)|syncChannels()]] mirrors that list (with category and position) into the `channels` table on boot and on every channel create, update or delete, then emits `channel.changed` so dashboards update their sidebar.

On ready the bot, in order: registers the `/engineer`, `/ticket` and `/e-ticket` commands, syncs channels, [[apps/bot/src/index.ts#async function backfill(guild: Guild)|backfills]] recent history, runs any moderator actions requested while it was offline, wakes the analyzer, and finally re-reads recent ticket threads (below).

### Ticket threads

Threads are not channels: they never get a channel button and never appear in the feed. The one exception is a **ticket's thread** (`tickets.discord_thread_id`: opened from the dashboard with "Open ticket thread in Discord", by `/e-ticket` on an `/engineer` conversation, or for a `/ticket` request). Its messages are stored so the ticket drawer can show the conversation in its **Thread** section ([[apps/web/src/components/TicketThread.tsx#export function TicketThread|TicketThread]]) without leaving the dashboard. [[apps/bot/src/threads.ts#export async function ticketThreadParent|ticketThreadParent()]] decides: the message's channel is a thread, its parent passes `isWatchable` (so `WATCH_CHANNEL_IDS` and the staff channel still apply), and some ticket has that thread id. Everything else in threads is ignored, as before.

- **Stored, never analyzed.** [[apps/bot/src/ingest.ts#export async function ingestMessage|ingestMessage]] (with [[apps/bot/src/ingest.ts#parentChannelId?: string|parentChannelId]]) writes them like any message, with the thread's id as `channel_id`, the parent in `parent_channel_id`, and `analysis_status = 'skipped'`, edits included. The [[apps/bot/src/analyzer.ts#where parent_channel_id is null|analyzer's claim]] also skips any row with a parent, so no Claude call, no budget, no labels and no risk. The pre-filter's flood check, the header's message counts and member profiles leave them out too.
- **Moderators only.** A ticket thread can be a private conversation (a `/ticket` or `/e-ticket` request), and the dashboard is public to watch. So [[apps/api/src/index.ts#if (await isThreadChannel(q.channel))|GET /api/messages]] answers 401 for a thread's id unless the caller is a moderator (Discord session or the admin token), and [[apps/api/src/stream.ts#const data = await publicMessageById|the public stream]] never sends thread rows, even though the bot still emits `message.created` for them. Signed out, the drawer says "Sign in to read the thread".
- **Polled, not streamed.** `EventSource` can't send the moderator's bearer token, so a signed-in drawer loads the thread when it opens, re-reads it every 10 seconds while open, and has a "Refresh" button. The thread id is never in the channel list, so the feed can't show it.
- **A reply answers the ticket.** When a stored thread message comes from a person other than the ticket's asker (not a bot, so never this bot's greeting), [[apps/bot/src/answers.ts#export async function markReplies|markReplies()]] sets an active ticket still `unanswered` to `replied` in the same transaction and emits `ticket.changed`, so the card shows "💬 replied" and leaves Unanswered live. That includes a 🛠 `/e-ticket` ticket, whose thread already holds the engineer's replies when the backfill below reads it. The same rule covers a Discord reply in the channel (see [Answers and reply assist](/docs/answers-and-assist)). After the backfill on boot, the rule runs once over everything already stored. No Claude call ([Decisions](/docs/decisions#unanswered-is-a-ticket-filter)).
- **Backfill.** A ticket usually gets its thread id *after* the bot has posted in it (the greeting comes first), so live events alone would miss the start. On every `ticket.changed` the bot checks for a thread it hasn't read yet ([[apps/bot/src/threads.ts#export async function onTicketChanged|onTicketChanged()]]) and stores its latest 100 messages; on boot [[apps/bot/src/threads.ts#export async function backfillTicketThreads|backfillTicketThreads()]] does the same for the threads of tickets active in the last 14 days (at most 100 threads). Inserts are idempotent on the Discord id, as with the channel backfill.

## 3. Moderator actions

The dashboard never talks to Discord. Every moderator action (**Open ticket thread**, **Timeout**, **Ban** and **Grant Helper role**) takes the same path: the API writes a request row, the bot (the only process with a Discord session) carries it out, and the result comes back to every dashboard through the outbox like any other change. [[apps/api/src/index.ts#async function requestModAction|requestModAction()]] inserts a `mod_actions` row and emits `mod_action.requested` in one transaction; the bot hears the NOTIFY and runs [[apps/bot/src/mod-actions.ts#export async function runModAction|runModAction()]].

```sequence
participants: ui=Dashboard | api=API | pg=Postgres | bot=Bot | d=Discord
ui -> api: POST /api/tickets/:id/open-thread, /api/authors/:id/timeout, /ban or /helper-role (Bearer: Discord session or ADMIN_TOKEN)
api -> pg: insert mod_actions (type, target, status pending) + events row
api --> ui: 202 (Audit row appears as pending)
pg --> bot: NOTIFY mod_action.requested
note bot: claim: UPDATE … SET status='running' WHERE status='pending'
bot -> d: open_thread: startThread on the source message, post summary, tag the user, add the moderator · timeout: member.timeout(N min) · ban: guild.members.ban · grant_role: roles.add, then DM the moderator's message if any
d --> bot: ok, or an error such as Missing Permissions
bot -> pg: status done or failed + result text · events row (mod_action.changed; ticket.changed for a thread)
pg --> api: NOTIFY
api --> ui: SSE: Audit row turns done or failed with the result; ticket shows "Thread open"
```

| Action | Requested by | Bot does | Result in Audit | Can fail because |
|---|---|---|---|---|
| Open ticket thread | Ticket drawer → "Open ticket thread in Discord" | [[apps/bot/src/mod-actions.ts#async function openThread|openThread()]]: reuses an existing thread on the message or starts one (a private one with the member for a `/ticket` or `/e-ticket` request), posts the summary and priority, tags the author, marks the ticket `open` with its thread id. Then it [[apps/bot/src/mod-actions.ts#async function addModerator|adds the moderator who clicked]] to the thread, so it shows up for them even in a channel they don't follow, unarchiving the thread first if it has auto-archived. The button disappears once a thread exists; if a request still arrives for one (two near-simultaneous clicks, or a direct POST to the route), the requester is added to the existing thread the same way. Only a "Sign in with Discord" moderator can be added: the admin token has no Discord account behind it | "opened thread …; added <name>", or "thread already exists (…); added <name>" | The source message was deleted, or the channel isn't a text channel. Adding the moderator is best effort: if Discord refuses (e.g. they left the server) or the existing thread was deleted or is archived and can't be reopened, the thread still counts as opened and the result ends "; couldn't add <name> (…)" |
| Timeout | Bad actors → "Timeout 10m", or the profile's Moderate box with a length from 1 minute to 1 week ([[apps/api/src/index.ts#app.post("/api/authors/:id/timeout"|route]]) | [[apps/bot/src/mod-actions.ts#async function timeout(client: Client|timeout()]]: fetches the member, calls Discord's timeout for that long with the message (or "Flagged by Sturt's Station") as the audit-log reason, then DMs the message if there is one | "timed out <name> for 1h; DM sent"; the button turns into "⏱ Timed out · N m left" ([[apps/web/src/components/Panels.tsx#function TimeoutControl|TimeoutControl]]), or shows the failure with a retry | **Role order:** Discord only lets a bot time out members whose highest role is *below* the bot's own. Otherwise it answers "Missing Permissions", the row is marked `failed`, and that text is shown next to the button and in Audit. Fix it in Server Settings → Roles by dragging the bot's role above the members it should moderate. |

| Ban | Bad actors → "Ban" then "Confirm ban?", or the profile's Moderate box ([[apps/api/src/index.ts#app.post("/api/authors/:id/ban"|route]]) | [[apps/bot/src/mod-actions.ts#async function ban(client: Client|ban()]]: DMs the message first (once banned they share no server with the bot), then bans by id with the message as the reason. Messages are kept as evidence | "banned <name>"; the timeout button is replaced by "⛔ Banned" | Needs **Ban Members**, and the same role order rule as timeouts. The bot checks both first and says which one failed. |
| Grant Helper role | Helpers → "⭐ Grant Helper role", or the profile's Moderate box ([[apps/api/src/index.ts#app.post("/api/authors/:id/helper-role"|route]]) | [[apps/bot/src/mod-actions.ts#async function grantRole|grantRole()]]: finds the "Helper" role or creates it (teal, not mentionable), checks the bot may assign it ([[apps/bot/src/mod-actions.ts#async function canManage|canManage()]]), adds it, then DMs the message if there is one | "gave <name> the Helper role" | Needs **Manage Roles**, and the role must sit *below* the bot's highest role (one the bot creates does; one you made yourself may not). Discord only says "Missing Permissions", so the bot names the cause: missing Manage Roles, or `"Helper" is above the bot's highest role "…"`. |

**Bans follow Discord** ([[apps/bot/src/bans.ts#export async function recordUnban|bans.ts]]). "⛔ Banned" comes from the member's newest ban-related row, so the bot records when a dashboard ban stops holding:

- **Unbanned in Discord** (`GuildBanRemove`, via the GuildModeration intent): an `unban` row, "by Discord".
- **Rejoined** (`GuildMemberAdd`) after ever being banned from the dashboard: a `rejoin` row, which also notifies moderators ("⛔ <name> rejoined after a ban", under Bad actors). Rejoining is only possible once unbanned, so it clears the chip too.
- **On startup** ([[apps/bot/src/bans.ts#export async function reconcileBans|reconcileBans()]]) every member the dashboard shows as banned is checked against Discord's ban list, catching unbans made while the bot was offline.

Both rows are written as `done`, so the bot never tries to run them; the dashboard reads a newer `unban` or `rejoin` as "no ban in force" ([[apps/web/src/components/Panels.tsx#export function latestAction|latestAction()]]). Bans made in Discord itself aren't tracked.

Shared mechanics:

- **A message to the member** (optional, up to 1,000 characters) goes two places: Discord's audit log as the reason (first 512 characters), and a DM from the bot. DMs are best effort: members can turn off DMs from server members, so the result says "DM sent" or "DM not delivered" instead of failing the action.
- **Claiming** is a conditional update from `pending` to `running` ([[apps/bot/src/mod-actions.ts#async function claim(id: number)|claim()]]), so a duplicate notification can't run an action twice.
- **Failures are results, not crashes.** Whatever Discord answers is written to `result` with status `failed` ([[apps/bot/src/mod-actions.ts#async function finish|finish()]]), so the moderator sees why in the Audit tab instead of a silent no-op.
- **Crash safety.** On boot, [[apps/bot/src/mod-actions.ts#export async function runPendingModActions|runPendingModActions()]] runs anything still pending, and fails (rather than retries) anything left `running` for more than 2 minutes: re-running a timeout is harmless, but a duplicate thread post isn't.

## 4. Three commands, three jobs

| Command | Job | Where it happens | Creates a ticket? |
|---|---|---|---|
| `/engineer` | Talk to a person now | A private thread with the member and the engineer role | No |
| `/ticket` | Put a request on the Sturt's Station dashboard | A private (ephemeral) reply; no thread | Yes, `suggested` in the queue |
| `/e-ticket` | Turn an `/engineer` conversation into a ticket | Inside the `/engineer` thread | Yes (or updates the one it made) |

Until 2026-12-01 `/engineer` and `/ticket` did nearly the same thing (a form, a thread and a ticket), so they were split: one is a conversation, the other is a ticket, and `/e-ticket` joins them when a conversation needs tracking. All three take no options: typing the command and pressing Enter opens a form, or (for `/e-ticket`) just runs. Registration is guild-scoped (`guild.commands.set`) so commands appear immediately, not after the hour-long global propagation.

### Talk to an Engineer (`/engineer`)

An MVP of Railway's feature of the same name: a conversation with a person, not a ticket.

```sequence
participants: u=Member | d=Discord | bot=Bot | pg=Postgres
u -> d: /engineer + Enter (no options)
d -> bot: interaction (chat input command)
bot --> u: modal: topic · details (optional) · project (optional)
u -> d: submit
d -> bot: modal submit (customId engineer)
note bot: defer ephemeral reply
bot -> d: private thread in the asking channel, add member
bot -> pg: insert engineer_threads (thread, member, topic, project)
bot -> d: in the thread: greeting + @engineer role (adds engineers) + embed: topic, project, "run /e-ticket here"
bot --> u: "An engineer has been notified. Continue in #thread"
```

- **The form** ([[apps/bot/src/engineer.ts#export async function handleEngineerCommand|handleEngineerCommand()]]) asks only what an engineer needs to start talking: the topic, optional details and an optional project ID/URL. No category or urgency: nothing is being triaged yet.
- **One private thread** ([[apps/bot/src/engineer.ts#export async function handleEngineerModal|handleEngineerModal()]]) with the member, in the channel they ran it from (its parent channel if they ran it inside a thread), so project details stay out of public. Mentioning `ENGINEER_ROLE_ID` adds that role's members to the thread, so engineers and the member talk in one place. Internal context (their other tickets, a risk warning) is never posted there, because the member can read it. A staff-only #talk-to-engineer thread existed until 2026-12-01; that channel, if it still exists, stays out of the feed and can be deleted.
- **No ticket.** The thread is recorded in `engineer_threads` so `/e-ticket` knows it's an `/engineer` conversation and who the member is. A database failure doesn't stop the conversation; `/e-ticket` just won't recognise that thread.

### Open a ticket (`/ticket`)

- **The form** ([[apps/bot/src/requests.ts#export async function handleTicketCommand|handleTicketCommand()]]) asks for category ▾, urgency ▾, a one-line summary and details. Urgency choices are worded by impact ("Urgent: production is down") so members self-rate honestly.
- **On submit** ([[apps/bot/src/requests.ts#export async function handleTicketModal|handleTicketModal()]]) it always creates a new ticket ([[apps/bot/src/tickets.ts#export async function createRequestTicket|createRequestTicket()]]: the member asked for one explicitly, so no merging). It starts `suggested` in the triage queue like any other, with **no thread and nothing posted publicly**.
- **The reply is private** (ephemeral): "🎫 Ticket #N is with the Railway team", plus the self-serve offer (matching docs, earlier answers and the two buttons) when anything matches. An ephemeral message has no link, so the dashboard shows the offer without "view in Discord".
- **When staff pick it up**, "Open ticket thread in Discord" on the dashboard opens a **private** thread with the member and the moderator who clicked in that channel ([[apps/bot/src/mod-actions.ts#async function openThread(client: Client, ticketId: number, mod: Moderator)|openThread()]]): the request was made privately, so the conversation stays private too. Tickets from public messages still get a public thread on the message.

### Conversation to ticket (`/e-ticket`)

```sequence
participants: e=Engineer | d=Discord | bot=Bot | ai=Claude | pg=Postgres
e -> d: /e-ticket (inside an /engineer thread)
d -> bot: interaction
bot -> pg: engineer_threads row for this thread? (else ephemeral "run it in an /engineer thread")
bot -> d: fetch the thread's last 100 messages
bot -> pg: the member's messages in the 24 h before the thread opened (up to 15)
bot -> ai: draft: title, category, priority, summary, details (structured output; budget guard)
bot -> pg: saveThreadTicket: new open 🛠 ticket linked to the thread, or update the one it made · ticket.changed
bot -> d: public in the thread: "🎫 Ticket #N" embed (title, summary, category, priority)
```

- **Who runs it:** anyone in the thread, usually the engineer once it's clear the problem needs tracking (a bug, a follow-up, a Linear issue). The result is posted publicly in the thread so the member sees what was written about them.
- **What Claude reads** ([[apps/bot/src/e-ticket.ts#export async function handleETicketCommand|handleETicketCommand()]]): the thread, oldest first, with each line marked member, staff or bot; and the member's **original messages**: what they posted elsewhere in the 24 hours before asking for an engineer, often the question that led there. Both are wrapped as untrusted content.
- **The draft** ([[apps/bot/src/e-ticket.ts#export async function draftTicket|draftTicket()]]) is Claude Sonnet with a zod schema: category and priority are enums, so the output always fits the ticket table. It goes through the daily LLM budget guard and is logged as `e_ticket` usage.
- **Without Claude** (no API key, over budget, an API error) it still makes the ticket from the member's topic and messages ([[apps/bot/src/e-ticket.ts#export function fallbackDraft|fallbackDraft()]]), category other, priority medium, and the footer says so.
- **Saving** ([[apps/bot/src/tickets.ts#export async function saveThreadTicket|saveThreadTicket()]]): the first run creates an **open** ticket marked **🛠 ENGINEER** (an engineer is already talking to them) with the thread as its Discord thread, and stores the ticket id on the thread. Running it again **updates that ticket** with the conversation so far, keeping its status. It takes the same per-author lock as the analyzer and runs incident detection on a new ticket. Urgent and high tickets go to Linear like any other.
- **On the dashboard** the drawer shows "🛠 From an /engineer conversation", the summary, Claude's write-up, the project and "Open the conversation ↗".

**Errors** in any command get an ephemeral "didn't go through" reply ([[apps/bot/src/index.ts#Events.InteractionCreate|interaction handler]]) and are logged.

## 5. Self-serve help: docs and earlier answers first

When a new ticket appears, the bot offers what might already answer it: as a reply to the question for a ticket from a message ([[apps/bot/src/self-serve.ts#export async function offerHelp|offerHelp()]]), or in the member's private reply for `/ticket`:

- **Railway docs pages** matched by keyword from a hand-picked, link-checked index ([[packages/shared/src/railway-docs.ts#export const RAILWAY_DOCS|RAILWAY_DOCS]], [[packages/shared/src/railway-docs.ts#export function matchDocs|matchDocs()]]).
- **Earlier answers**: up to two past tickets in the same category that share at least two title words and have a community answer the checker graded correct, linked to that answer in Discord ([[apps/bot/src/self-serve.ts#export async function findHelp|findHelp()]]).
- **Two buttons** for the asker: "✅ That solved it" resolves the ticket; "🙋 I still need help" escalates it: priority up one level (low → medium → high) and "🙋 needs a human" on the dashboard, which sorts it up within its priority and can notify ([[apps/bot/src/self-serve.ts#export async function answerHelp|answerHelp()]]). Only the asker can press them; anyone else gets an ephemeral "Only @them can answer this one". The buttons disappear once answered.

It stays quiet when it would be noise: nothing matched, the ticket is **urgent** (production is down; a docs link would be tone-deaf), it came from an `/engineer` conversation (they asked for a person), the question is over 30 minutes old (a backfill after a restart), or `SELF_SERVE=off`. It offers once per ticket, never on a merge.

## 6. Building the demo server

[[apps/bot/src/setup-server.ts#const LAYOUT|setup-server.ts]] (`npm run setup-server`) is idempotent: it creates the Info, Support and Community categories with their channels if missing, moves stray channels under the right category, and posts the rules (including "staff will never DM you first") once. It prints the channel ids for an optional `WATCH_CHANNEL_IDS`.

## When to change this

- **One gateway process:** raise the backfill depth if restarts lose messages; a hot standby with an advisory-lock leader when uptime requires it; sharding only at 2,500 servers. [More](/docs/decisions#the-discord-gateway)
- **Suggestion-only moderation:** automatic, reversible timeouts for conclusive floods only, if raids outpace moderators. [More](/docs/decisions#moderation-stays-suggestion-only)
- **Ticket threads in the drawer, not analyzed:** analyze them when scams start landing inside ticket threads; move from polling to a moderator-authenticated stream past about 10 moderators with drawers open, or when the polling shows up in API load. [More](/docs/decisions#ticket-threads-in-the-drawer)

## Known limits

- **Single point of failure.** If the bot is down, backfill covers only the last 50 messages per channel. A hot standby would need leader election (an advisory lock) and sharding at scale.
- **Message Content is privileged.** Bots in more than 100 servers need Discord's approval.
- **Administrator today.** The bot needs View Channels, Read History, Send Messages, Manage Channels, Create Public and Private Threads, Send in Threads, Manage Threads and Moderate Members; it should be invited with exactly those.
- **`/engineer` replies reach the dashboard only once there's a ticket.** An `/engineer` thread is a conversation, not a ticket, so nothing from it is stored until someone runs `/e-ticket`; from then the ticket drawer's Thread section shows the whole thread (its last 100 messages, then live).
- **Ticket threads are for moderators, and up to 10 seconds behind.** Signed out, the Thread section shows only the Discord links. Signed in, it polls every 10 seconds (or on "Refresh") instead of streaming, because the public SSE stream can't carry them. [When to change it](/docs/decisions#ticket-threads-in-the-drawer).
- **Thread backfill is bounded.** After downtime only threads of tickets active in the last 14 days are re-read, 100 messages each, so an older ticket's thread can miss messages posted while the bot was down.
