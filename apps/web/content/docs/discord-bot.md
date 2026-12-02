---
title: Discord bot
summary: The single gateway process — intents and the session-start budget, channel sync and watching, moderator actions as database rows, the /engineer escalation flow, and building the demo server.
order: 40
---

## Design summary

`apps/bot` is the **only process with a Discord gateway session**. Discord allows one session per token, so it runs as exactly one replica, and every other service that needs Discord to *do* something writes a row and lets the bot carry it out. The bot ingests messages (see [Live streaming](/docs/streaming)), runs the analyzer (see [Analysis pipeline](/docs/analysis)), executes moderator actions requested from the dashboard, and handles the `/engineer` slash command.

## 1. Connecting

The client asks for four intents ([[apps/bot/src/index.ts#GatewayIntentBits.Guilds,|intents]]): Guilds, GuildMessages, **MessageContent** and **GuildMembers**. The last two are privileged: they must be switched on for the *main bot's* application in the developer portal. Without Message Content, messages arrive with empty text. Partials for messages and channels let the bot receive edits and deletes for messages sent before it started.

### The session-start budget

Every login spends one of Discord's roughly 1,000 daily session starts. An early version crash-looped on a misconfigured intent, the platform restarted it each time, and the bot burned the day's allowance and was locked out for 24 hours. Two defenses now exist:

- [[apps/bot/src/index.ts#async function loginWithBackoff|loginWithBackoff()]] retries **in-process** with exponential backoff (30 s doubling to 15 min). It recognizes "disallowed intents" and prints exactly what to toggle, and on "Not enough sessions remaining" waits until the reset time Discord reports.
- The Railway restart policy is bounded: `ON_FAILURE`, 10 retries ([[.railway/railway.ts#Bounded: an unbounded restart loop|railway.ts]]).

## 2. What gets watched

[[apps/bot/src/index.ts#function isWatchable|isWatchable()]] accepts text and announcement channels the bot can view and read history in, optionally narrowed by `WATCH_CHANNEL_IDS`, and always excludes the staff `#talk-to-engineer` channel. [[apps/bot/src/index.ts#async function syncChannels(guild: Guild)|syncChannels()]] mirrors that list (with category and position) into the `channels` table on boot and on every channel create, update or delete, then emits `channel.changed` so dashboards update their sidebar.

On ready the bot, in order: makes sure the engineer channel and the `/engineer` and `/ticket` commands exist, syncs channels, [[apps/bot/src/index.ts#async function backfill(guild: Guild)|backfills]] recent history, runs any moderator actions requested while it was offline, and wakes the analyzer.

## 3. Moderator actions

The dashboard never talks to Discord. Every moderator action (**Open ticket thread**, **Timeout**, **Ban** and **Grant Helper role**) takes the same path: the API writes a request row, the bot (the only process with a Discord session) carries it out, and the result comes back to every dashboard through the outbox like any other change. [[apps/api/src/index.ts#async function requestModAction|requestModAction()]] inserts a `mod_actions` row and emits `mod_action.requested` in one transaction; the bot hears the NOTIFY and runs [[apps/bot/src/mod-actions.ts#export async function runModAction|runModAction()]].

```sequence
participants: ui=Dashboard | api=API | pg=Postgres | bot=Bot | d=Discord
ui -> api: POST /api/tickets/:id/open-thread, /api/authors/:id/timeout, /ban or /helper-role (Bearer ADMIN_TOKEN)
api -> pg: insert mod_actions (type, target, status pending) + events row
api --> ui: 202 (Audit row appears as pending)
pg --> bot: NOTIFY mod_action.requested
note bot: claim: UPDATE … SET status='running' WHERE status='pending'
bot -> d: open_thread: startThread on the source message, post summary, tag the user · timeout: member.timeout(N min) · ban: guild.members.ban · grant_role: roles.add, then DM the moderator's message if any
d --> bot: ok, or an error such as Missing Permissions
bot -> pg: status done or failed + result text · events row (mod_action.changed; ticket.changed for a thread)
pg --> api: NOTIFY
api --> ui: SSE: Audit row turns done or failed with the result; ticket shows "Thread open"
```

| Action | Requested by | Bot does | Result in Audit | Can fail because |
|---|---|---|---|---|
| Open ticket thread | Ticket drawer → "Open ticket thread in Discord" | [[apps/bot/src/mod-actions.ts#async function openThread|openThread()]]: reuses an existing thread on the message or starts one, posts the summary and priority, tags the author, marks the ticket `open` with its thread id | "opened thread …" | The source message was deleted, or the channel isn't a text channel |
| Timeout | Bad actors → "Timeout 10m", or the profile's Moderate box with a length from 1 minute to 1 week ([[apps/api/src/index.ts#app.post("/api/authors/:id/timeout"|route]]) | [[apps/bot/src/mod-actions.ts#async function timeout(client: Client|timeout()]]: fetches the member, calls Discord's timeout for that long with the message (or "Flagged by Sturt's Station") as the audit-log reason, then DMs the message if there is one | "timed out <name> for 1h; DM sent"; the button turns into "⏱ Timed out · N m left" ([[apps/web/src/components/Panels.tsx#function TimeoutControl|TimeoutControl]]), or shows the failure with a retry | **Role order:** Discord only lets a bot time out members whose highest role is *below* the bot's own. Otherwise it answers "Missing Permissions", the row is marked `failed`, and that text is shown next to the button and in Audit. Fix it in Server Settings → Roles by dragging the bot's role above the members it should moderate. |

| Ban | Bad actors → "Ban" then "Confirm ban?", or the profile's Moderate box ([[apps/api/src/index.ts#app.post("/api/authors/:id/ban"|route]]) | [[apps/bot/src/mod-actions.ts#async function ban(client: Client|ban()]]: DMs the message first (once banned they share no server with the bot), then bans by id with the message as the reason. Messages are kept as evidence | "banned <name>"; the timeout button is replaced by "⛔ Banned" | Needs **Ban Members**, and the same role order rule as timeouts. The bot checks both first and says which one failed. |
| Grant Helper role | Helpers → "⭐ Grant Helper role", or the profile's Moderate box ([[apps/api/src/index.ts#app.post("/api/authors/:id/helper-role"|route]]) | [[apps/bot/src/mod-actions.ts#async function grantRole|grantRole()]]: finds the "Helper" role or creates it (teal, not mentionable), checks the bot may assign it ([[apps/bot/src/mod-actions.ts#async function canManage|canManage()]]), adds it, then DMs the message if there is one | "gave <name> the Helper role" | Needs **Manage Roles**, and the role must sit *below* the bot's highest role (one the bot creates does; one you made yourself may not). Discord only says "Missing Permissions", so the bot names the cause: missing Manage Roles, or `"Helper" is above the bot's highest role "…"`. |

Shared mechanics:

- **A message to the member** (optional, up to 1,000 characters) goes two places: Discord's audit log as the reason (first 512 characters), and a DM from the bot. DMs are best effort: members can turn off DMs from server members, so the result says "DM sent" or "DM not delivered" instead of failing the action.
- **Claiming** is a conditional update from `pending` to `running` ([[apps/bot/src/mod-actions.ts#async function claim(id: number)|claim()]]), so a duplicate notification can't run an action twice.
- **Failures are results, not crashes.** Whatever Discord answers is written to `result` with status `failed` ([[apps/bot/src/mod-actions.ts#async function finish|finish()]]), so the moderator sees why in the Audit tab instead of a silent no-op.
- **Crash safety.** On boot, [[apps/bot/src/mod-actions.ts#export async function runPendingModActions|runPendingModActions()]] runs anything still pending, and fails (rather than retries) anything left `running` for more than 2 minutes: re-running a timeout is harmless, but a duplicate thread post isn't.

## 4. Talk to an Engineer (`/engineer`)

An MVP of Railway's feature of the same name, including the 2023 upgrade that added categories, urgency and project context.

```sequence
participants: u=Member | d=Discord | bot=Bot | pg=Postgres
u -> d: /engineer + Enter (no options)
d -> bot: interaction (chat input command)
bot --> u: modal: category ▾ · urgency ▾ · summary · details · project (optional)
u -> d: submit
d -> bot: modal submit (customId engineer)
note bot: defer ephemeral reply
bot -> d: private thread in the asking channel, add member
bot -> pg: upsertEngineerTicket: new ticket, or merge into their open one in the same category · ticket.changed
note pg: dashboard shows the ticket marked 🛠 (via NOTIFY → API → SSE); urgent/high also becomes a Linear issue
bot -> d: in the thread: greeting + @engineer role (adds engineers) + embed: category, urgency, project, ticket #
bot --> u: "An engineer has been notified. Continue in #thread"
```

- **The command** ([[apps/bot/src/engineer.ts#export const engineerCommand|engineerCommand]]) has **no options**: typing `/engineer` and pressing Enter opens the form, and category and urgency are dropdowns inside it ([[apps/bot/src/requests.ts#export const categorySelect|categorySelect]], [[apps/bot/src/requests.ts#export const urgencySelect|urgencySelect]]), so nothing is typed in chat. A modal holds at most five components: two dropdowns and three text fields. Urgency choices are worded by impact ("Urgent: production is down"), so members self-rate honestly.
- **Registration** is guild-scoped (`guild.commands.set`) so it's available immediately, not after the hour-long global propagation.
- **One thread** ([[apps/bot/src/engineer.ts#export async function handleEngineerModal|handleEngineerModal()]]): a **private** thread with the member in the channel they ran it from (its parent channel if they ran it inside a thread), so project details stay out of public. The bot posts the request there and mentions `ENGINEER_ROLE_ID`, which adds that role's members to the private thread, so engineers and the member talk in one place. Internal context (their other tickets, a risk warning) is deliberately not posted: the member can read the thread. It's on the dashboard instead. Until 2026-12-02 a second thread went to a staff-only #talk-to-engineer channel; it was dropped because two threads for one request confused everyone. That channel, if it still exists, stays out of the feed and can be deleted. Category and urgency come back with the submitted form ([[apps/bot/src/requests.ts#export function pickedCategoryAndUrgency|pickedCategoryAndUrgency()]]). Forms opened before the dropdowns existed carried them in the `customId` (`engineer:<category>:<urgency>`), which is still read as a fallback.
- **It becomes a ticket** ([[apps/bot/src/tickets.ts#export async function upsertEngineerTicket|upsertEngineerTicket()]]), because a member explicitly asking for a human is the strongest escalation signal the system gets. Title = the summary, priority = the urgency, category from the command. The member's private thread is stored as the ticket's Discord thread (so its status is `open`), and the staff thread, project and details go in `engineer_*` columns. If the member already has an active ticket in the same category from the last 2 hours, the request **merges into it** (priority raised if higher) rather than splitting one problem into two tickets. It takes the same per-author advisory lock as the analyzer, and a new ticket runs incident detection like any other. On the dashboard it's marked **🛠 ENGINEER**, leads its priority level, and the drawer shows the details with links to the private thread and the staff thread. A database failure doesn't lose the request: the staff thread is still posted, with "ticket not recorded" in the embed.
- **Errors** get an ephemeral "didn't go through" reply ([[apps/bot/src/index.ts#Events.InteractionCreate|interaction handler]]) and are logged.

## 5. Open a ticket (`/ticket`)

The public counterpart to `/engineer`: for "I need help" rather than "I need a Railway engineer privately".

- **The command** ([[apps/bot/src/requests.ts#export const ticketCommand|ticketCommand]]) has no options either. The form asks for category ▾, urgency ▾, a one-line summary and details ([[apps/bot/src/requests.ts#export async function handleTicketCommand|handleTicketCommand()]]).
- **On submit** ([[apps/bot/src/requests.ts#export async function handleTicketModal|handleTicketModal()]]) it always creates a new ticket ([[apps/bot/src/tickets.ts#export async function createRequestTicket|createRequestTicket()]]: the member asked for one explicitly, so no merging), opens a **public** thread "🎫 #N summary" in that channel, adds the member, posts the request, and marks the ticket `open` with that thread ([[apps/bot/src/tickets.ts#export async function attachTicketThread|attachTicketThread()]]). Public, because the community can answer too. The member gets an ephemeral "Ticket #N is open. Continue in #thread".
- **Then self-serve help** is offered in the thread (next section).

## 6. Self-serve help: docs and earlier answers first

When a new ticket appears, from a question in a channel or from `/ticket`, the bot replies with what might already answer it ([[apps/bot/src/self-serve.ts#export async function offerHelp|offerHelp()]]):

- **Railway docs pages** matched by keyword from a hand-picked, link-checked index ([[packages/shared/src/railway-docs.ts#export const RAILWAY_DOCS|RAILWAY_DOCS]], [[packages/shared/src/railway-docs.ts#export function matchDocs|matchDocs()]]).
- **Earlier answers**: up to two past tickets in the same category that share at least two title words and have a community answer the checker graded correct, linked to that answer in Discord ([[apps/bot/src/self-serve.ts#export async function findHelp|findHelp()]]).
- **Two buttons** for the asker: "✅ That solved it" resolves the ticket; "🙋 I still need help" escalates it: priority up one level (low → medium → high) and "🙋 needs a human" on the dashboard, which sorts it up within its priority and can notify ([[apps/bot/src/self-serve.ts#export async function answerHelp|answerHelp()]]). Only the asker can press them; anyone else gets an ephemeral "Only @them can answer this one". The buttons disappear once answered.

It stays quiet when it would be noise: nothing matched, the ticket is **urgent** (production is down; a docs link would be tone-deaf), it's an `/engineer` request (they asked for a person), the question is over 30 minutes old (a backfill after a restart), or `SELF_SERVE=off`. It offers once per ticket, never on a merge.

## 7. Building the demo server

[[apps/bot/src/setup-server.ts#const LAYOUT|setup-server.ts]] (`npm run setup-server`) is idempotent: it creates the Info, Support and Community categories with their channels if missing, moves stray channels under the right category, and posts the rules (including "staff will never DM you first") once. It prints the channel ids for an optional `WATCH_CHANNEL_IDS`.

## When to change this

- **One gateway process:** raise the backfill depth if restarts lose messages; a hot standby with an advisory-lock leader when uptime requires it; sharding only at 2,500 servers. [More](/docs/decisions#the-discord-gateway)
- **Suggestion-only moderation:** automatic, reversible timeouts for conclusive floods only, if raids outpace moderators. [More](/docs/decisions#moderation-stays-suggestion-only)

## Known limits

- **Single point of failure.** If the bot is down, backfill covers only the last 50 messages per channel. A hot standby would need leader election (an advisory lock) and sharding at scale.
- **Message Content is privileged.** Bots in more than 100 servers need Discord's approval.
- **Administrator today.** The bot needs View Channels, Read History, Send Messages, Manage Channels, Create Public and Private Threads, Send in Threads, Manage Threads and Moderate Members; it should be invited with exactly those.
- **`/engineer` replies aren't relayed.** Engineers reply in the member's private thread (linked from the ticket); and messages in the thread aren't streamed to the dashboard ([FUTURE.md](https://github.com/jacksturt/support-radar/blob/main/FUTURE.md)).
