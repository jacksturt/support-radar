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

On ready the bot, in order: makes sure the engineer channel and `/engineer` command exist, syncs channels, [[apps/bot/src/index.ts#async function backfill(guild: Guild)|backfills]] recent history, runs any moderator actions requested while it was offline, and wakes the analyzer.

## 3. Moderator actions

The dashboard never talks to Discord. [[apps/api/src/index.ts#async function requestModAction|requestModAction()]] inserts a `mod_actions` row and emits `mod_action.requested` in one transaction; the bot hears the NOTIFY and runs [[apps/bot/src/mod-actions.ts#export async function runModAction|runModAction()]].

```sequence
participants: ui=Dashboard | api=API | pg=Postgres | bot=Bot | d=Discord
ui -> api: POST /api/tickets/3/open-thread (Bearer ADMIN_TOKEN)
api -> pg: insert mod_actions (pending) + events row
api --> ui: 202 (row shows as pending in Audit)
pg --> bot: NOTIFY mod_action.requested
note bot: claim: UPDATE … WHERE status='pending' → running
bot -> d: startThread on the source message · post summary, tag the user
bot -> pg: status done/failed + result · ticket.discord_thread_id · events
pg --> ui: Audit row turns done; ticket shows "Thread open"
```

- **Claiming** is a conditional update from `pending` to `running` ([[apps/bot/src/mod-actions.ts#async function claim(id: number)|claim()]]), so a duplicate notification can't run an action twice.
- **Open thread** ([[apps/bot/src/mod-actions.ts#async function openThread|openThread()]]) reuses an existing thread on the message if there is one, posts the summary and priority, tags the author, and marks the ticket `open`.
- **Timeout** needs the bot's role to sit above the member's highest role; otherwise Discord answers "Missing Permissions", which lands in the Audit tab as the result.
- **Crash safety.** On boot, [[apps/bot/src/mod-actions.ts#export async function runPendingModActions|runPendingModActions()]] runs anything still pending, and fails (rather than retries) anything left `running` for more than 2 minutes: re-running a timeout is harmless, but a duplicate thread post isn't.

## 4. Talk to an Engineer (`/engineer`)

An MVP of Railway's feature of the same name, including the 2023 upgrade that added categories, urgency and project context.

```sequence
participants: u=Member | d=Discord | bot=Bot | staff=#talk-to-engineer
u -> d: /engineer category:deploy urgency:urgent
d -> bot: interaction (chat input command)
bot --> u: modal: summary · details · project (optional)
u -> d: submit
d -> bot: modal submit (customId engineer:deploy:urgent)
note bot: defer ephemeral reply
bot -> d: private thread in the asking channel, add member, greeting
bot -> staff: public thread in staff channel: embed with member, category, urgency, project, link, recent tickets, risk warning
bot --> u: "An engineer has been notified. Continue in #thread"
```

- **The command** ([[apps/bot/src/engineer.ts#export const engineerCommand|engineerCommand]]) has two required choice options, category and urgency. Urgency choices are worded by impact ("Urgent: production is down"), so members self-rate honestly.
- **Registration** is guild-scoped (`guild.commands.set`) so it's available immediately, not after the hour-long global propagation.
- **The staff channel** ([[apps/bot/src/engineer.ts#export async function ensureEngineerChannel|ensureEngineerChannel()]]) is created on first boot under "🔒 Staff", with `@everyone` denied View Channel. The bot is allowed, and so is `ENGINEER_ROLE_ID` when set. The overwrites only apply at creation; changing the role later means editing the channel.
- **The handler** ([[apps/bot/src/engineer.ts#export async function handleEngineerModal|handleEngineerModal()]]) uses a **private** thread for the member, so project details stay out of public, and adds their three most recent Support Radar tickets plus a warning if their risk score is at or above the flag threshold. Category and urgency travel in the modal's `customId` (`engineer:<category>:<urgency>`), so no server-side state is needed between the command and the submit.
- **Errors** get an ephemeral "didn't go through" reply ([[apps/bot/src/index.ts#Events.InteractionCreate|interaction handler]]) and are logged.

## 5. Building the demo server

[[apps/bot/src/setup-server.ts#const LAYOUT|setup-server.ts]] (`npm run setup-server`) is idempotent: it creates the Info, Support and Community categories with their channels if missing, moves stray channels under the right category, and posts the rules (including "staff will never DM you first") once. It prints the channel ids for an optional `WATCH_CHANNEL_IDS`.

## Known limits

- **Single point of failure.** If the bot is down, backfill covers only the last 50 messages per channel. A hot standby would need leader election (an advisory lock) and sharding at scale.
- **Message Content is privileged.** Bots in more than 100 servers need Discord's approval.
- **Administrator today.** The bot needs View Channels, Read History, Send Messages, Manage Channels, Create Public and Private Threads, Send in Threads, Manage Threads and Moderate Members; it should be invited with exactly those.
- **`/engineer` is one-way.** Engineers reply in the member's private thread; there's no relay from the staff thread and no dashboard view of open requests yet ([FUTURE.md](https://github.com/jacksturt/support-radar/blob/main/FUTURE.md)).
