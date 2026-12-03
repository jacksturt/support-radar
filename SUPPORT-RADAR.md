# STURT'S STATION: Features, Architecture and Decisions

A one-page companion to the [README](README.md): what the system does, how each part works and why it was built that way. The in-app docs at [/docs](https://web-production-53dfcafc.up.railway.app/docs) are the primary, more detailed reference, with links to the exact lines of code; read those first. Checked against the code on `main` on 2026-12-03. If this file and the code disagree, the code wins. Please fix this file.

**Live:** [dashboard](https://web-production-53dfcafc.up.railway.app) · [docs](https://web-production-53dfcafc.up.railway.app/docs) · [QA checklist](https://web-production-53dfcafc.up.railway.app/checklist) · [API health](https://api-production-ea6c4345.up.railway.app/healthz) · Railway project `support-radar` (production)

**The brief:** a Discord bot that streams a server's messages through a back-end into a front-end. **What was built:** that pipeline, a Claude-powered triage layer on top of it, a simulated Railway community to exercise it, and a phone-friendly dashboard for a support engineer on call.

---

## Principles

These came first; the features follow from them.

| Principle | What it means in practice |
|---|---|
| **Humans reply, AI assists** | No auto-replies and no send button. Reply assist gives talking points and polishes *your* draft. Moderation is suggested, never automatic. This comes from my first-round answer about hating robot and cookie-cutter support. |
| **The feed never waits for the AI** | Messages stream in about a second. Analysis arrives afterwards as a second event. If Claude is slow, rate-limited, over budget or down, the feed still works. |
| **Boring infrastructure** | One Postgres does the storage, event bus, work queue and replay. No Redis, no broker, no queue library. |
| **Cheap by default** | A hard daily LLM budget, a regex pre-filter before Claude, Haiku for the high-volume work and Sonnet only where accuracy matters. Classification costs about $0.0003 a message. |
| **Increase the "IOPS between human interactions"** | Railway's phrase ([Support Engineering is Engineering](https://blog.railway.com/p/support-engineering-is-engineering)). Automate internal busywork so engineers spend more time talking to users, not less. |

## System topology

| Service | Code | Stack | Replicas | Role |
|---|---|---|---|---|
| `bot` | `apps/bot` | discord.js 14, tsx | **exactly 1** | The only Discord gateway session. Stores messages, runs the analysis worker, carries out moderator actions, handles `/engineer`, `/ticket` and `/e-ticket`. |
| `api` | `apps/api` | Hono, tsx | N (stateless) | REST snapshot, SSE stream, admin actions, reply assist. Runs migrations before each deploy. |
| `web` | `apps/web` | React 19, Vite, Tailwind 4 | N | Static dashboard (desktop and mobile). |
| `simulator` | `apps/simulator` | discord.js 14 | 1 | Logs in 7 persona bots and plays scenarios. |
| Postgres | Railway template | Postgres | 1 | Data, `events` outbox, LISTEN/NOTIFY bus, `SKIP LOCKED` queue. |
| shared | `packages/shared` | Drizzle, zod | – | Schema, taxonomy, events, LLM client and budget, DTOs, personas. |

```mermaid
flowchart LR
  D[Discord gateway] -->|messages, edits, deletes, /engineer| B["bot (1)"]
  B -->|INSERT row + outbox event, one transaction| PG[(Postgres)]
  PG -->|"NOTIFY (ids only)"| A["api (N)"]
  A -->|SSE| W[web]
  W -->|REST snapshot + admin POSTs| A
  B -.->|analyzer claims rows: FOR UPDATE SKIP LOCKED| PG
  B -->|classify| H[Claude Haiku]
  A -->|reply assist, answer check| S[Claude Sonnet]
  PG -->|NOTIFY mod_action / sim| B & SIM[simulator]
  SIM -->|7 persona bots| D
```

## Features

### Live feed

| Aspect | Detail |
|---|---|
| What | Every watched channel, with edits and deletes applied in place, reply context, and a colored sentiment bar on each card. Unread dots for other channels. |
| How | Bot transaction: upsert author → insert message (`analysis_status='pending'`) → insert `events` row. A trigger calls `pg_notify('radar_events', 'id\|type\|ref')`, which is delivered **on commit only**. Each API replica's LISTEN connection hydrates the event once and fans it out to its SSE clients. |
| Gap-free | The snapshot includes `lastEventId`; the browser opens `/api/stream?since=<id>`. On reconnect, `EventSource` sends `Last-Event-ID` and the API replays the outbox, merging repeated updates to the same object. On boot, the bot backfills the last 50 messages per channel (idempotent on the Discord id). |
| Why SSE | Traffic is server→browser; actions are plain POSTs. SSE gives reconnection and resume for free over plain HTTP. WebSockets are on the [roadmap](FUTURE.md) for when two-way presence is needed. |
| Code | `apps/bot/src/ingest.ts`, `apps/api/src/stream.ts`, `apps/api/src/hydrate.ts`, `apps/web/src/store.ts` |

### AI triage

| Aspect | Detail |
|---|---|
| What | Per message: **intent** (question, bug report, billing, feature request, feedback, answer, chitchat, abuse), **sentiment** (-1 to 1), **bad-actor labels** with confidence, an optional **ticket suggestion**. |
| Pipeline | Regex pre-filter (rate, duplicates, scam/promo patterns). A conclusive result such as a flood skips the LLM. Otherwise Claude Haiku 5.5 is called with structured output (a zod schema, effort low), given the message, the last 10 channel messages, the author's prior flags and the pre-filter hints. Results are merged (max confidence per label), then risk, ticket and incident are updated, then NOTIFY. |
| Safety | User text is HTML-escaped inside XML tags and treated as data. The eval includes injection and tag-breakout fixtures. Labels describe the *author's* behavior, so someone reporting a scam is never labeled a scammer. |
| Concurrency | `FOR UPDATE SKIP LOCKED` claims; a per-author advisory lock prevents duplicate tickets; stale claims are re-picked after 2 minutes; 3 retries, then `failed`, which the UI shows. |
| Edits | Re-analyzed, because editing a harmless message into a scam is a known way to evade moderation. Only *new* labels add risk. |
| Code | `apps/bot/src/prefilter.ts`, `classify.ts`, `analyzer.ts`, `packages/shared/src/taxonomy.ts` |

### Bad actors and risk

| Aspect | Detail |
|---|---|
| Labels | Mean, Harassment, Hate/racist, Scammer, Spammer, Self-promo, NSFW, Violent/extremist. Each has a risk weight (e.g. Scammer 35, Self-promo 4). Labels are shown from 0.6 confidence. |
| Risk | Sum of weight × confidence, **halving every 24h**. Flagged at 25: a scammer is flagged immediately, while a spammer cools off. |
| Profile | Any member's name opens their profile: risk over time (from the `risk_events` ledger), flagged messages first with "+N risk" and the reason, every message across channels, checked answers, moderator actions and their organisation. Editing or deleting a message after it was flagged adds risk once. |
| Action | **Timeout 10m** and **Ban** (asks to confirm) on each Bad actors row; on a profile, a **Moderate** box: timeout (1 minute to 1 week), ban or ⭐ Helper role, with an optional message the bot DMs to the member and saves as the Discord audit reason. Each is queued as a `mod_actions` row, carried out by the bot, and shown in the Audit tab with its result (Discord's reason on failure, with Retry). Unbans and rejoins in Discord clear "⛔ Banned". |
| Code | `taxonomy.ts` (`LABEL_INFO`, `FLAG_THRESHOLD`), `apps/web/src/components/Panels.tsx` (`BadActors`), `AuthorProfile.tsx`, `ModPanel.tsx`, `apps/bot/src/mod-actions.ts`, `bans.ts` |

### Tickets

| Aspect | Detail |
|---|---|
| What | Every Railway question becomes a ticket (title, category, priority, summary), including how-tos as low priority, so the queue shows what's being asked even when the community answers it. |
| Merging | Follow-ups from the same person on the same topic join their existing ticket. |
| Order | Priority first (urgent → low); a scam aimed at the asker counts as at least high. Within a priority: 🚨 scam, 🛠 engineer, 🙋 needs a human, ⚠️ wrong answer, then most recent activity. A **Newest** sort (most recently opened first) is one click away and remembered per browser. |
| Filters | **Active**, **Unanswered** (every active ticket still tagged "no reply", any priority, thread or not) and **Closed**. A Discord reply from anyone but the asker flips the card to "💬 replied". |
| Actions | **Open ticket thread in Discord** (the bot opens a thread on the source message, or a private one for a `/ticket` request, tags the user, posts the summary and adds the moderator who clicked), **Resolve**, **Dismiss suggestion**, **◆ Create Linear issue**. |
| Code | `apps/bot/src/tickets.ts`, `apps/bot/src/mod-actions.ts`, `apps/web/src/components/Panels.tsx`, `ticketSort.ts` |

### Incident detection

| Aspect | Detail |
|---|---|
| Rule | **3 or more different people** opening deploy/build/networking tickets **within 10 minutes** → "Possible incident" banner. The three categories count together because one outage gets described all three ways. |
| Action | **Mark resolved** (admin). |
| Next | A long-window version ("10 Postgres questions this month means a docs gap") is on the [roadmap](FUTURE.md). |

### Community answer checking

| Aspect | Detail |
|---|---|
| Why | A confident wrong answer is worse than no answer: the asker thanks the person, stops waiting, and commits their database password. |
| Linking | An "answer" message is linked to a ticket if it replies to the question, mentions the asker, or lands in the same channel within 15 minutes of an open question. |
| Checking | Claude Sonnet, with a primer of Railway facts, gives one of four verdicts: ✅ correct, ◐ partial, ⚠️ looks wrong, ❔ can't verify. "Can't verify" is allowed so the model isn't pushed to guess. |
| Effect | The ticket's `answer_state` follows the latest verdict. A wrong answer moves its ticket to the top of its own priority level, shows "⚠️ possibly wrong answer" on an amber card, and adds a gentle-correction bullet to reply assist. |
| Scams | A scam-labeled message that replies to or mentions the asker during the ticket's conversation marks the ticket 🚨 and ranks it as at least high priority: harm in progress, but still below an urgent outage. |
| Code | `apps/bot/src/answers.ts` |

### Unanswered filter

A filter in the Tickets tab, next to Active and Closed: every Active ticket whose card says "no reply" (`answer_state` = `unanswered`), any priority, thread or not, in the usual ticket order. The card's tag and the filter share one predicate, so the two can't disagree. A Discord reply from anyone but the asker, in the ticket's thread or with Reply on its message, marks it "💬 replied" and takes it out. Wrong-answer tickets aren't in it; they show ⚠️ on their cards under Active.

### Reply assist

| Step | Detail |
|---|---|
| 1. Talking points | 3–5 notes, not prose: what they need, what to check (PORT, healthchecks, reference variables, the status page), what to confirm first, and tone ("this is prod, acknowledge the impact"). |
| 2. Human writes | The text box starts empty and is never pre-filled. |
| 3. Freshen up | Polishes *your* draft for clarity and warmth, with no new facts, promises or boilerplate. Changes show as a word-level diff you accept or reject. |
| 4. Copy-only | No send button. A person posts it, so a person owns it. |
| Audit | Requests are logged in `reply_assists`; the final message isn't. |
| Code | `apps/api/src/assist.ts`, `apps/web/src/components/ReplyAssist.tsx` |

### Discord commands: `/engineer`, `/ticket`, `/e-ticket`

| Aspect | Detail |
|---|---|
| Inspiration | Railway's [Talk to an Engineer](https://railway.com/changelog/2023-02-10-talk-to-an-engineer) and its [June 2023 upgrade](https://railway.com/changelog/2023-06-09-talk-to-an-engineer-upgrades). |
| `/engineer` | A **conversation**. Form: topic, optional details, optional project. Opens **one private thread** with the member in the channel they asked from and mentions `ENGINEER_ROLE_ID`, which adds engineers. No ticket; the thread is recorded in `engineer_threads`. |
| `/ticket` | A **ticket**. Form: category ▾, urgency ▾ (worded by impact), summary, details. Creates a `suggested` ticket with no thread and posts nothing publicly; the member's private reply confirms it and offers matching docs with ✅/🙋 buttons. Staff "Open ticket thread" makes a private thread with the member and the moderator who clicked. |
| `/e-ticket` | **Conversation → ticket.** Run inside an `/engineer` thread. Claude Sonnet reads the thread plus the member's messages from the 24 h before it and writes title, category, priority, summary and a write-up (zod schema, budget guard). Creates an open 🛠 ticket linked to the thread, or updates the one it made. Without Claude it uses the topic. |
| On the dashboard | 🛠 tickets lead their priority level; the drawer shows "From an /engineer conversation", the write-up, project and a link to the thread. Urgent/high go to Linear. |
| Code | `apps/bot/src/engineer.ts`, `apps/bot/src/requests.ts`, `apps/bot/src/e-ticket.ts` |

### Linear sync

| Aspect | Detail |
|---|---|
| What | **Urgent and high** tickets automatically become Linear issues in the support team (`LINEAR_TEAM_KEY`). Lower priorities stay in the dashboard, because every question is a ticket and creating issues for all of them would flood Linear. |
| Issue contents | The ticket title; a description with the summary, category, priority, reporter, a link to Sturt's Station, and every source message quoted with a link to the Discord message; Linear priority (Urgent=1, High=2); labels `sturts-station` and the category (created if missing); state **Todo**. |
| On demand | **◆ Create Linear issue** in any ticket, at any priority. A moderator who has connected their Linear account (**Connect Linear** in the Admin drawer, after Sign in with Discord) gets the issue assigned to them. |
| Two-way status | Dashboard → Linear: Resolve → Done, Dismiss → Canceled, reopen → Todo. Linear → dashboard via a signed webhook (`/webhooks/linear`): Done → resolved, Canceled or Duplicate → dismissed, any open state on a closed ticket → reopened. Merged follow-ups are posted as comments. |
| Exactly once | Every API replica hears `ticket.changed`, so each step starts with a conditional `UPDATE` claim in Postgres; only the replica whose claim succeeds calls Linear. `linear_state_type` stores the issue's last known state, which stops the webhook and the outbound sync from bouncing a change back and forth. A crashed claim is freed after 2 minutes. On boot and on reconnect a sweep catches up on tickets from the last 24 hours, so turning the integration on doesn't import weeks of old tickets. |
| Security | The webhook needs a valid HMAC-SHA256 `Linear-Signature` over the raw body (constant-time compare) and a `webhookTimestamp` within 5 minutes. |
| Off switch | Disabled unless `LINEAR_API_KEY` and `LINEAR_TEAM_KEY` are set. It's off in e2e and, by default, in local dev. |
| UI | `◆ RAI-n` on the ticket row and a "RAI-n in Linear ↗" link in the ticket. |
| Code | `apps/api/src/linear.ts`, migration `0004_linear_sync.sql` |

### Dashboard UX

| Surface | Detail |
|---|---|
| Desktop | Discord-like three columns: channels · feed · triage (Tickets with Active / Unanswered / Closed filters, Bad actors, Helpers, Trends, Audit). Header stats: msgs/min, mood over 1h, open tickets, flagged, AI spend today. |
| Mobile | One pane at a time with a bottom **Feed / Triage** bar (open-ticket count, red dot for flagged users or wrong answers). A Discord-style **left channel drawer** opened by ☰ or a swipe from the left edge. The stats row scrolls sideways, and the layout leaves room for the notch and home bar. `/#triage` deep-links to triage. |
| Admin | **Sign in with Discord**: anyone who can moderate the Discord server can act, and the Audit tab records who. The `ADMIN_TOKEN` remains for scripts and previews. Anyone can watch; only moderators act. |

### Engineering docs (`/docs`)

| Aspect | Detail |
|---|---|
| What | Fourteen in-app pages (architecture overview, getting started, changelog, live streaming, analysis, answers and reply assist, Discord bot, Linear, dashboard, simulator and eval, operations, decisions, contributing, and a searchable glossary from feature to code), linked from the dashboard header. |
| Code references | `[[path#needle\|label]]` in the markdown resolves to the first line containing the needle, **at build time** (`apps/web/docs-plugin.ts`). On the live site, chips open GitHub at the exact commit that was built; in dev, VS Code or Cursor. A reference whose anchor disappears shows as a red chip and a banner, logs a build warning, and fails e2e SR-027. |
| Diagrams | Fenced `sequence` blocks render as themed SVG sequence diagrams. |
| Bundle | Loaded lazily on `/docs` only, so the dashboard doesn't carry markdown or highlighting. |
| Code | `apps/web/content/docs/*.md`, `apps/web/docs-plugin.ts`, `apps/web/src/docs/` |

### Persona simulator

Seven persona bots (Founder Fred, newton-a-newcomer, powder-a-poweruser, fiona-a-feature-fan, scallywag-a-scammer posing as "Railway Support", sparticus-a-spammer and trinny-a-troll) play **Outage morning**, **Normal day** and **Raid** scenarios from the Admin drawer. Haiku writes lines in character from the live history; every step has a scripted fallback. The scammer's lines and the wrong-answer step are fully scripted, because Claude (rightly) won't write them, and refusal-shaped text is treated as a refusal.

### More features

| Feature | Detail | Docs |
|---|---|---|
| Docs before a human | The bot replies to a question (and to every `/ticket`, privately) with matching Railway docs pages and earlier answers checked correct. **✅ That solved it** closes the ticket ("✅ self-served"); **🙋 I still need help** raises its priority, marks it "🙋 needs a human" and notifies. | [Discord bot](https://web-production-53dfcafc.up.railway.app/docs/discord-bot) |
| Helpers | Members ranked by their checked answers (✅ +1, ◐ +½, ⚠️ −1, halving every 14 days); "⭐ Suggested Helper" over the threshold; a moderator grants a Helper role in Discord with one click. | [Dashboard](https://web-production-53dfcafc.up.railway.app/docs/dashboard) |
| Trends and IOPS | Per category: tickets in 30 days against a threshold ("🔁 Repeat issue"), weekly bars, recurring words. Above them, human contact over 7 days: first human reply, share answered within an hour, answers and resolutions per day. | [Decisions](https://web-production-53dfcafc.up.railway.app/docs/decisions) |
| Message history | Every edit saves the replaced text with its verdict; moderators open "(edited)" or "message deleted" to see every version. | [Dashboard](https://web-production-53dfcafc.up.railway.app/docs/dashboard) |
| Notifications | Browser notifications while the dashboard is open, per kind: possible incidents, urgent tickets, scams aimed at someone, engineer requests, wrong answers, docs that didn't help, bad actors, banned members rejoining. Clicking one opens the ticket or profile. | [Dashboard](https://web-production-53dfcafc.up.railway.app/docs/dashboard) |
| Ticket threads in the drawer | Once a ticket has a Discord thread, signed-in moderators read it in the ticket drawer's **Thread** section (refreshed every 10 s). Thread messages are stored, never analyzed, and never in the feed or the public stream. | [Dashboard](https://web-production-53dfcafc.up.railway.app/docs/dashboard) |
| Open in the apps | Discord and Linear links open the desktop or mobile apps (`discord://`, `linear://`), with an "in browser" link next to each; "Open ticket thread in Discord" opens the thread once the bot has made it, and following a thread link adds the moderator to it. | [Dashboard](https://web-production-53dfcafc.up.railway.app/docs/dashboard) |
| Organisations | Moderators tag members with an organisation (picking an existing one keeps its spelling); tickets show "🏢 Acme Rockets" and list that organisation's other open tickets. Mocked until Railway accounts can be linked. | [Decisions](https://web-production-53dfcafc.up.railway.app/docs/decisions) |

### QA checklist (`/checklist`)

Every user-facing feature is an item with a stable `SR-` id, a phase (**dashboard**: verifiable with web, API and Postgres; **live**: needs Discord, Claude, Linear or Railway), its e2e status and numbered steps a newcomer can follow, behind each item's **Steps** button. Pass / fail / weird marks are saved per browser. `e2e/checklist.spec.ts` fails if the checklist and the specs disagree about coverage. Also at `/dev/checklist`.

## Data model

| Table | Purpose |
|---|---|
| `channels` | Watched channels with their category and position (synced from Discord). |
| `authors` | Discord users: risk score, label counts, bot flag, organisation. (Ban state comes from the latest ban/unban in `mod_actions`.) |
| `messages` | Content, reply links, mentions, `analysis_status`, soft delete. |
| `message_revisions` | The text and verdict each edit replaced. |
| `risk_events` | The risk ledger: every change to a member's risk, with the message behind it. Draws the profile chart. |
| `analyses` | Intent, sentiment, labels and confidences, ticket suggestion, source (`llm` / `prefilter` / both), model, latency. |
| `tickets` | Title, category, priority, summary, status (`suggested`/`open`/`resolved`/`dismissed`), `message_ids`, Discord thread, `answer_state`, and the Linear issue id, identifier, URL, last known state, claim time and number of messages synced. |
| `ticket_replies` | Community answers linked to tickets, with verdict and explanation. |
| `incidents` | Category, ticket ids, author count, status. |
| `engineer_threads` | `/engineer` conversations, linked to the ticket `/e-ticket` makes. |
| `moderator_links` | A moderator's connected Linear account (Connect Linear). |
| `mod_actions` | Discord actions (`open_thread`, `timeout`, `ban`, `grant_role`, plus recorded `unban` and `rejoin`), who asked, status and result: the audit log. |
| `events` | Outbox: id, type, ref. Drives NOTIFY and SSE replay. |
| `sim_runs`, `reply_assists`, `llm_usage` | Simulator progress, assist audit, per-call token cost. |

## Configuration

| Variable | Services | Notes |
|---|---|---|
| `DATABASE_URL` | all | Reference to `Postgres.DATABASE_URL` on Railway; `localhost:5433/radar` locally. |
| `ANTHROPIC_API_KEY` | api, bot, simulator | Secret. |
| `DAILY_LLM_BUDGET_USD` | api, bot, simulator | Hard daily cap; default 1. |
| `DISCORD_TOKEN`, `GUILD_ID` | bot (+ `GUILD_ID` on simulator) | Secret token. |
| `WATCH_CHANNEL_IDS` | bot | Optional allow-list. |
| `ENGINEER_ROLE_ID` | bot | Optional: staff role for `/engineer`. |
| `PERSONA_TOKENS` | simulator | JSON map of persona → token. |
| `ADMIN_TOKEN` | api | Break-glass bearer token for scripts and previews; moderators sign in with Discord. |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `SESSION_SECRET`, `PUBLIC_API_URL` | api | Sign in with Discord: the OAuth app, the session signing key, and the callback base. |
| `LINEAR_CLIENT_ID`, `LINEAR_CLIENT_SECRET` | api | Connect Linear: issues a moderator creates are assigned to them. |
| `LIVE_INTEGRATIONS` | api, bot, simulator | Unset: Discord and Linear on in production, off in PR environments. `on`/`off` overrides. |
| `LINEAR_API_KEY`, `LINEAR_TEAM_KEY`, `LINEAR_WEBHOOK_SECRET` | api | Linear sync; off when the key is empty. |
| `GUILD_ID` | api | Builds Discord message links in Linear issues. |
| `PORT`, `CORS_ORIGINS` | api | CORS references the web domain. |
| `VITE_API_URL` | web (build time) | References the api's public domain. |
| `VITE_DEV_TOOLS` | web (build time) | `true` serves the QA checklist in a production build (set on Railway). |

The full list, with defaults and where to get each value, is in [Getting started](https://web-production-53dfcafc.up.railway.app/docs/getting-started#environment-variables). Secrets are set from `.env` via stdin and kept in IaC with `preserve()`. Nothing secret is in git.

## Deployment

Infrastructure as Code in `.railway/railway.ts` (`npx railway config plan` / `apply`). Every push to `main` redeploys once CI passes (Railway's Wait for CI; `typecheck` and `e2e` are also required checks on pull requests), and watch patterns limit rebuilds to the services whose code changed plus `packages/shared` (web rebuilds on any code change, because the docs resolve code references at build time). Each pull request gets a PR environment with seeded demo data, where the bot, the simulator and Linear stay off. The api runs `npm run migrate` before each deploy, so a failed migration blocks the release. The bot is pinned to 1 replica with in-process login backoff and `ON_FAILURE` ×10 restarts. That's because a crash loop once burned Discord's ~1000 daily session starts and locked the bot out for a day.

## Decisions log

The in-app page [Decisions and when to change them](https://web-production-53dfcafc.up.railway.app/docs/decisions) expands each of these with what it costs, the signals to watch, the next step and how big it is.

| # | Decision | Chosen | Over | Why | Revisit when |
|---|---|---|---|---|---|
| D1 | Browser transport | SSE | WebSockets, polling | One-way traffic; free reconnect and resume; no library | The browser needs to send often (presence, typing, co-editing). Not for scale alone |
| D2 | Event bus | Postgres outbox + LISTEN/NOTIFY | Redis pub/sub | Transactional (fires only on commit), replayable, no extra service | Sustained hundreds of events/sec with commit latency rising, dozens of listeners, or events leaving this database. Then keep the outbox and add a relay to Redis or NATS |
| D3 | Process split | Bot / API / web / simulator | One process | The gateway must be a singleton; the API should scale and deploy independently | Restarts lose messages (hot standby with leader election), or the analyzer needs its own replicas (oldest pending message over ~30 s) |
| D4 | Classifier | Pre-filter + Claude Haiku | VADER / small toxicity model | Sarcasm, impersonation, "this is f***ing broken" (frustrated, not toxic), ticket summaries | LLM spend is a real line item (100k messages/day ≈ $30/day), or thousands of moderator-labeled messages exist to train a cheaper first pass |
| D5 | Work queue | `FOR UPDATE SKIP LOCKED` | BullMQ, pg-boss | ~15 lines, no dependency | Delayed jobs, more job types, or a raid starving real questions. Fairness first, then pg-boss |
| D6 | Replies | Reply assist, copy-only | Auto-drafted / auto-sent replies | Specific, owned, human replies; slower on purpose | Never for sending. Drafting stays human |
| D7 | Ticket scope | Every question gets a ticket, how-tos included (as low priority) | Only escalations | Nothing in the system yet points people to an existing doc or thread, so any question without a ticket could go unanswered unnoticed. Ticketing everything is the safety net, and it makes community answer checking possible | The bot can point to docs and past threads itself. Then a question gets the links first, and only becomes a ticket for a human when the person says they didn't help (or doesn't respond) — see FUTURE.md |
| D8 | Answer checking | Sonnet with a primer and a "can't verify" option | Haiku, or no checking | Accuracy matters more than cost here; low volume | A real Railway docs index exists (see FUTURE.md) |
| D9 | Incident rule | 3 people / 10 min, deploy+build+networking pooled | Per-category thresholds | One outage gets described three ways | A few weeks of real history show false alarms (more than ~1 a week). Then a per-category baseline |
| D10 | Moderation | Suggest + human action + audit | Auto-timeout / auto-ban | A fooled classifier can only mislabel, never punish | Raids outpace moderators. Then automatic, reversible timeouts for conclusive floods only |
| D11 | Deploy config | Railway IaC (`railway.ts`) | `railway.json` | Config-as-code JSON is deprecated | – |
| D12 | Mobile | One pane + bottom bar + left drawer | A stacked responsive column | On a phone the triage panel was squeezed; Discord users already know the drawer | – |
| D13 | Talk to an Engineer | `/engineer` = private thread only; `/ticket` = ticket only; `/e-ticket` joins them | One command doing both; a staff thread; DMs | Each command does one job; a conversation only becomes a ticket when someone decides it needs tracking | Engineers forget `/e-ticket` and conversations go untracked (then auto-draft when a thread goes quiet) |
| D14 | E2E tests | Real browser + API + Postgres; tests write rows and events directly | Mocked API, a Discord sandbox | Exercises the real NOTIFY → SSE path with no Discord or Claude cost | – |
| D15 | Linear integration | Automatic issues for urgent and high tickets, status synced both ways | A button; every ticket | Every question is a ticket, so creating issues for all of them would flood Linear | Volume or the team's workflow changes |
| D17 | Queue order | Priority first, with a scam aimed at the asker counting as at least high (P1); within a priority 🚨 scam → 🛠 engineer → wrong answer → recency | Wrong answers or scams above every priority | A low how-to with a bad reply shouldn't bury a production outage or a billing problem. A scam targeting one person is urgent for them, so it's raised to high, but an urgent outage (P0) affects everyone and still comes first | Real queue data shows wrong answers waiting too long at low priority |
| D16 | Linear exactly-once | Conditional-UPDATE claims in Postgres + a last-known-state column | A leader replica; a queue | Reuses the database already there; no new process; also stops webhook loops | – |

## Quality

| Check | Result |
|---|---|
| Classifier eval (`npm run eval`, 41 fixtures + 9 Q/A pairs, ~$0.03) | Label F1 87–95%, intent 98–100%, tickets 98–100%, wrong answers caught 4/4, right answers passed 4/4. One known flake: a threat once labeled Mean instead of Violent. |
| E2E (Playwright) | 84 tests in 20 spec files, desktop and an iPhone 13 viewport: feed and live streaming, reconnect and resync, triage, profiles, moderation, sign-in, self-serve help, insights, notifications, the Linear webhook and Connect Linear, ticket threads in the drawer, app links, the docs and the QA checklist. `npm run test:e2e:fast` runs 3 local shards (~2 min), `npm run test:e2e` one process (~4 min); CI runs 3 shards on separate runners. See [e2e/README.md](e2e/README.md). |
| Linear live check | Against the real team: issue created once, priority Urgent, labels, follow-up comment, Resolve → Done; test issue deleted afterwards. |
| QA checklist | [`/checklist`](https://web-production-53dfcafc.up.railway.app/checklist): one item per feature with steps, phase and e2e status (see above); `e2e/checklist.spec.ts` keeps the e2e status honest. |

## Known problems

- **Single gateway.** If the bot is down, backfill only covers 50 messages per channel. Scaling would need sharding plus leader election.
- **NOTIFY isn't durable on its own.** Replay depends on the browser's `Last-Event-ID`. The outbox needs a retention job. A browser more than 2,000 events behind resyncs (reloads its snapshot) instead of replaying.
- **The LLM makes mistakes.** Conservative prompting and a 0.6 display threshold help. The eval set is small and written by one person. Labels can be biased against dialects and non-native English.
- **Prompt injection is mitigated, not solved.** But nothing happens automatically.
- **Privacy.** Content goes to a third-party LLM and is soft-deleted, not erased. A real deployment needs retention rules, a privacy notice and secret redaction.
- **The flood queue has no priority.** A raid delays analysis of real questions; this needs per-author fairness in claims.
- **Answer checking only knows what the model knows about Railway.** Linking answers to questions is heuristic, and "Unanswered" depends on it.
- **Moderator access is all or nothing.** Anyone who can moderate the Discord server can do everything; no finer roles.
- **Threads stay out of the feed.** A ticket's thread (including an `/engineer` thread once `/e-ticket` makes it a ticket) is stored, never analyzed, and shown only in the ticket drawer, to signed-in moderators (polled every 10 s); other threads aren't ingested.

## Roadmap

See [FUTURE.md](FUTURE.md): customer and organisation timelines with Plain, linking Discord members to Railway accounts, WebSockets for two-way features, Web Push, more platforms, and the next step for each feature already built (helpers, self-serve help, Trends, IOPS, notifications, slash commands).

---

## Changelog

In the spirit of Railway's changelog: one entry per merged pull request since PR #1, and one per day for the history before that (below). The full entries live in the app at [/docs/changelog](https://web-production-53dfcafc.up.railway.app/docs/changelog) ([source](apps/web/content/docs/changelog.md)).

| # | Date | Headline |
|---|---|---|
| PR #20 | 2026-12-03 | The journey, in my own words |
| PR #19 | 2026-12-03 | README points to /docs; every feature on /checklist with steps |
| PR #18 | 2026-12-03 | Discord and Linear links open the apps |
| PR #17 | 2026-12-03 | Any Discord reply marks a ticket replied (re-lands #16) |
| PR #14 | 2026-12-03 | Ticket threads in the drawer (with #15: Unanswered matches "no reply") |
| PR #13 | 2026-12-03 | Sort tickets by Newest |
| PR #11 | 2026-12-03 | Unanswered is a filter in Tickets |
| PR #10 | 2026-12-03 | Moderate the scammer from the 🚨 alert |
| PR #9 | 2026-12-03 | Pick an existing organisation |
| PR #8 | 2026-12-03 | The test suite in three parts |
| PR #7 | 2026-12-03 | Every member name opens their profile |
| PR #6 | 2026-12-03 | Docs brought up to date |
| PR #5 | 2026-12-03 | Open thread adds you |
| PR #4 | 2026-12-03 | Building with agents |
| PR #3 | 2026-12-02 | Required checks on main |
| PR #2 | 2026-12-02 | Nothing ships red |
| PR #1 | 2026-12-01 | Bans follow Discord |
| #0005 | 2026-12-01 | Helpers, repeat issues (Trends), IOPS, edit history, notifications, resync |
| #0004 | 2026-11-30 | Bad actor profiles, a stream that always comes back, Sturt's Station |
| #0003 | 2026-11-28 | Talk to an Engineer, Linear sync, a dashboard for your phone, docs in the app |
| #0002 | 2026-11-25 | Every question gets a ticket, community answers get checked |
| #0001 | 2026-11-24 | Support Radar ships |

**Coming up:** see [FUTURE.md](FUTURE.md).
