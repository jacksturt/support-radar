# STURT'S STATION: Features, Architecture and Decisions

The long-form companion to the [README](README.md): what the system does, how each part works, why it was built that way, and what changed when. Checked against the code on `main` on 2026-11-28. If this file and the code disagree, the code wins. Please fix this file.

**Live:** [dashboard](https://web-production-53dfcafc.up.railway.app) · [API health](https://api-production-ea6c4345.up.railway.app/healthz) · Railway project `support-radar` (production)

**The brief:** a Discord bot that streams a server's messages through a back-end into a front-end. **What was built:** that pipeline, a Claude-powered triage layer on top of it, a simulated Railway community to exercise it, and a phone-friendly dashboard for a support engineer on call.

---

## Principles

These came first; the features follow from them.

| Principle | What it means in practice |
|---|---|
| **Humans reply, AI assists** | No auto-replies and no send button. Reply assist gives talking points and polishes *your* draft. Moderation is suggested, never automatic. This comes from my first-round answer about hating robot and cookie-cutter support. |
| **The feed never waits for the AI** | Messages stream in about a second. Analysis arrives afterwards as a second event. If Claude is slow, rate-limited, over budget or down, the feed still works. |
| **Boring infrastructure** | One Postgres does the storage, event bus, work queue and replay. No Redis, no broker, no queue library. |
| **Cheap by default** | A hard daily LLM budget, a regex pre-filter before Claude, and Haiku for the high-volume work. Total spend while building was about $0.10. |
| **Increase the "IOPS between human interactions"** | Railway's phrase ([Support Engineering is Engineering](https://blog.railway.com/p/support-engineering-is-engineering)). Automate internal busywork so engineers spend more time talking to users, not less. |

## System topology

| Service | Code | Stack | Replicas | Role |
|---|---|---|---|---|
| `bot` | `apps/bot` | discord.js 14, tsx | **exactly 1** | The only Discord gateway session. Stores messages, runs the analysis worker, carries out moderator actions, handles `/engineer`. |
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
| Action | **Timeout 10m** from the dashboard. It's queued as a `mod_actions` row, carried out by the bot, and recorded in the Audit tab. |
| Code | `taxonomy.ts` (`LABEL_INFO`, `FLAG_THRESHOLD`), `apps/web/src/components/Panels.tsx` (`BadActors`) |

### Tickets

| Aspect | Detail |
|---|---|
| What | Every Railway question becomes a ticket (title, category, priority, summary), including how-tos as low priority, so the queue shows what's being asked even when the community answers it. |
| Merging | Follow-ups from the same person on the same topic join their existing ticket. |
| Order | Possibly-wrong-answer tickets first, then urgent → low, then most recently updated. |
| Actions | **Open ticket thread** (the bot opens a Discord thread on the source message, tags the user and posts the summary), **Resolve**, **Dismiss suggestion**. |
| Code | `apps/bot/src/tickets.ts`, `apps/bot/src/mod-actions.ts` |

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
| Effect | The ticket's `answer_state` follows the latest verdict. A wrong answer moves its ticket to the top of its own priority level, leads the Unanswered tab, and adds a gentle-correction bullet to reply assist. |
| Scams | A scam-labeled message that replies to or mentions the asker during the ticket's conversation marks the ticket 🚨 and ranks it as at least high priority: harm in progress, but still below an urgent outage. |
| Code | `apps/bot/src/answers.ts` |

### Unanswered queue

People who asked for help and have had no reply, mention or answer, oldest first, with a waiting time that turns amber at 5 minutes and red at 15. It works as a live first-response-time view. Wrong-answer tickets sit above it. *(Heuristic: see Known problems.)*

### Reply assist

| Step | Detail |
|---|---|
| 1. Talking points | 3–5 notes, not prose: what they need, what to check (PORT, healthchecks, reference variables, the status page), what to confirm first, and tone ("this is prod, acknowledge the impact"). |
| 2. Human writes | The text box starts empty and is never pre-filled. |
| 3. Freshen up | Polishes *your* draft for clarity and warmth, with no new facts, promises or boilerplate. Changes show as a word-level diff you accept or reject. |
| 4. Copy-only | No send button. A person posts it, so a person owns it. |
| Audit | Requests are logged in `reply_assists`; the final message isn't. |
| Code | `apps/api/src/assist.ts`, `apps/web/src/components/ReplyAssist.tsx` |

### Talk to an Engineer (`/engineer`, MVP)

| Aspect | Detail |
|---|---|
| Inspiration | Railway's [Talk to an Engineer](https://railway.com/changelog/2023-02-10-talk-to-an-engineer) and its [June 2023 upgrade](https://railway.com/changelog/2023-06-09-talk-to-an-engineer-upgrades), which added categories, urgency and project context. |
| User flow | `/engineer` → pick a **category** and **urgency** (Low → "Urgent: production is down") → a form asks for a summary, details and an optional project ID/URL → an ephemeral confirmation. |
| What happens | A **private thread** with the member in the channel they asked from, so project details stay out of public. A thread in the staff-only **#talk-to-engineer** channel with an embed showing member, category, urgency, project, a link to the private thread, their 3 most recent tickets, the ticket number, and a warning if they're flagged. |
| On the dashboard | Each request becomes a ticket marked **🛠 ENGINEER** (priority = urgency), or merges into the member's open ticket in the same category. It leads its priority level; the drawer shows the details, project and links to both threads. Urgent and high requests also become Linear issues. |
| Staff channel | Created on first boot under "🔒 Staff"; `@everyone` can't view it; excluded from the feed and from LLM spend. `ENGINEER_ROLE_ID` grants a role access and pings it. |
| Code | `apps/bot/src/engineer.ts` |

### Linear sync

| Aspect | Detail |
|---|---|
| What | **Urgent and high** tickets automatically become Linear issues in the support team (`LINEAR_TEAM_KEY`). Lower priorities stay in the dashboard, because every question is a ticket and creating issues for all of them would flood Linear. |
| Issue contents | The ticket title; a description with the summary, category, priority, reporter, a link to Sturt's Station, and every source message quoted with a link to the Discord message; Linear priority (Urgent=1, High=2); labels `support-radar` and the category (created if missing); state **Todo**. |
| Two-way status | Dashboard → Linear: Resolve → Done, Dismiss → Canceled, reopen → Todo. Linear → dashboard via a signed webhook (`/webhooks/linear`): Done → resolved, Canceled or Duplicate → dismissed, any open state on a closed ticket → reopened. Merged follow-ups are posted as comments. |
| Exactly once | Every API replica hears `ticket.changed`, so each step starts with a conditional `UPDATE` claim in Postgres; only the replica whose claim succeeds calls Linear. `linear_state_type` stores the issue's last known state, which stops the webhook and the outbound sync from bouncing a change back and forth. A crashed claim is freed after 2 minutes. On boot and on reconnect a sweep catches up on tickets from the last 24 hours, so turning the integration on doesn't import weeks of old tickets. |
| Security | The webhook needs a valid HMAC-SHA256 `Linear-Signature` over the raw body (constant-time compare) and a `webhookTimestamp` within 5 minutes. |
| Off switch | Disabled unless `LINEAR_API_KEY` and `LINEAR_TEAM_KEY` are set. It's off in e2e and, by default, in local dev. |
| UI | `◆ RAI-n` on the ticket row and a "RAI-n in Linear ↗" link in the ticket. |
| Code | `apps/api/src/linear.ts`, migration `0004_linear_sync.sql` |

### Dashboard UX

| Surface | Detail |
|---|---|
| Desktop | Discord-like three columns: channels · feed · triage (Tickets, Bad actors, Unanswered, Audit). Header stats: msgs/min, mood over 1h, open tickets, flagged, AI spend today. |
| Mobile | One pane at a time with a bottom **Feed / Triage** bar (open-ticket count, red dot for flagged users or wrong answers). A Discord-style **left channel drawer** opened by ☰ or a swipe from the left edge. The stats row scrolls sideways, and the layout leaves room for the notch and home bar. `/#triage` deep-links to triage. |
| Admin | One shared `ADMIN_TOKEN` entered in the Admin drawer and remembered in localStorage. Anyone can watch; only moderators act. |

### Engineering docs (`/docs`)

| Aspect | Detail |
|---|---|
| What | Ten in-app reference docs (overview, streaming, analysis, answers and assist, Discord bot, Linear, dashboard, simulator and eval, operations, contributing), linked from the dashboard header. |
| Code references | `[[path#needle\|label]]` in the markdown resolves to the first line containing the needle, **at build time** (`apps/web/docs-plugin.ts`). On the live site, chips open GitHub at the exact commit that was built; in dev, VS Code or Cursor. A reference whose anchor disappears shows as a red chip and a banner, logs a build warning, and fails e2e SR-027. |
| Diagrams | Fenced `sequence` blocks render as themed SVG sequence diagrams. |
| Bundle | Loaded lazily on `/docs` only, so the dashboard doesn't carry markdown or highlighting. |
| Code | `apps/web/content/docs/*.md`, `apps/web/docs-plugin.ts`, `apps/web/src/docs/` |

### Persona simulator

Seven persona bots (fred-a-frustrated-founder, newton-a-newcomer, powder-a-poweruser, fiona-a-feature-fan, scallywag-a-scammer posing as "Railway Support", sparticus-a-spammer and trinny-a-troll) play **Outage morning**, **Normal day** and **Raid** scenarios from the Admin drawer. Haiku writes lines in character from the live history; every step has a scripted fallback. The scammer's lines and the wrong-answer step are fully scripted, because Claude (rightly) won't write them, and refusal-shaped text is treated as a refusal.

## Data model

| Table | Purpose |
|---|---|
| `channels` | Watched channels with their category and position (synced from Discord). |
| `authors` | Discord users: risk score, label counts, bot flag. |
| `messages` | Content, reply links, mentions, `analysis_status`, soft delete. |
| `analyses` | Intent, sentiment, labels and confidences, ticket suggestion, source (`llm` / `prefilter` / both), model, latency. |
| `tickets` | Title, category, priority, summary, status (`suggested`/`open`/`resolved`/`dismissed`), `message_ids`, Discord thread, `answer_state`, and the Linear issue id, identifier, URL, last known state, claim time and number of messages synced. |
| `ticket_replies` | Community answers linked to tickets, with verdict and explanation. |
| `incidents` | Category, ticket ids, author count, status. |
| `mod_actions` | Queued Discord actions (`open_thread`, `timeout`), status and result: the audit log. |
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
| `ADMIN_TOKEN` | api | Moderator bearer token. |
| `LINEAR_API_KEY`, `LINEAR_TEAM_KEY`, `LINEAR_WEBHOOK_SECRET` | api | Linear sync; off when the key is empty. |
| `GUILD_ID` | api | Builds Discord message links in Linear issues. |
| `PORT`, `CORS_ORIGINS` | api | CORS references the web domain. |
| `VITE_API_URL` | web (build time) | References the api's public domain. |

Secrets are set from `.env` via stdin and kept in IaC with `preserve()`. Nothing secret is in git.

## Deployment

Infrastructure as Code in `.railway/railway.ts` (`npx railway config plan` / `apply`). Every push to `main` redeploys, and watch patterns limit rebuilds to the services whose code changed plus `packages/shared`. The api runs `npm run migrate` before each deploy, so a failed migration blocks the release. The bot is pinned to 1 replica with in-process login backoff and `ON_FAILURE` ×10 restarts. That's because a crash loop once burned Discord's ~1000 daily session starts and locked the bot out for a day.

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
| D13 | Talk to an Engineer | Private user thread + staff thread | DMs, a public thread | Account details stay private; staff context lives in one place | Engineers need to reply from the staff thread (relay) |
| D14 | E2E tests | Real browser + API + Postgres; tests write rows and events directly | Mocked API, a Discord sandbox | Exercises the real NOTIFY → SSE path with no Discord or Claude cost | – |
| D15 | Linear integration | Automatic issues for urgent and high tickets, status synced both ways | A button; every ticket | Every question is a ticket, so creating issues for all of them would flood Linear | Volume or the team's workflow changes |
| D17 | Queue order | Priority first, with a scam aimed at the asker counting as at least high (P1); within a priority 🚨 scam → 🛠 engineer → wrong answer → recency | Wrong answers or scams above every priority | A low how-to with a bad reply shouldn't bury a production outage or a billing problem. A scam targeting one person is urgent for them, so it's raised to high, but an urgent outage (P0) affects everyone and still comes first | Real queue data shows wrong answers waiting too long at low priority |
| D16 | Linear exactly-once | Conditional-UPDATE claims in Postgres + a last-known-state column | A leader replica; a queue | Reuses the database already there; no new process; also stops webhook loops | – |

## Quality

| Check | Result |
|---|---|
| Classifier eval (`npm run eval`, 41 fixtures + 9 Q/A pairs, ~$0.03) | Label F1 87–95%, intent 98–100%, tickets 98–100%, wrong answers caught 4/4, right answers passed 4/4. One known flake: a threat once labeled Mean instead of Violent. |
| E2E (`npm run test:e2e`, Playwright) | 31 specs covering desktop and mobile: feed, live streaming, triage, admin actions, phone layout, the Linear webhook, the docs, the QA checklist. ~2.5 min. See [e2e/README.md](e2e/README.md). |
| Linear live check | Against the real team: issue created once, priority Urgent, labels, follow-up comment, Resolve → Done; test issue deleted afterwards. |
| QA checklist | `/dev/checklist`: every check with steps, pass / fail / weird marks, phase (dashboard or live) and e2e status per item; `e2e/checklist.spec.ts` keeps the e2e status honest. |

## Known problems

- **Single gateway.** If the bot is down, backfill only covers 50 messages per channel. Scaling would need sharding plus leader election.
- **NOTIFY isn't durable on its own.** Replay depends on the browser's `Last-Event-ID`. The outbox needs a retention job, and replay is capped at 2000 events.
- **The LLM makes mistakes.** Conservative prompting and a 0.6 display threshold help. The eval set is small and written by one person. Labels can be biased against dialects and non-native English.
- **Prompt injection is mitigated, not solved.** But nothing happens automatically.
- **Privacy.** Content goes to a third-party LLM and is soft-deleted, not erased. A real deployment needs retention rules, a privacy notice and secret redaction.
- **The flood queue has no priority.** A raid delays analysis of real questions; this needs per-author fairness in claims.
- **Answer checking only knows what the model knows about Railway.** Linking answers to questions is heuristic, and so is "Unanswered".
- **Admin auth is one shared token.** No per-moderator identity.
- **Threads aren't streamed**, including ticket threads and `/engineer` threads.

## Roadmap

See [FUTURE.md](FUTURE.md): helper badges, docs and thread suggestions, customer and organisation timelines with Plain, account linking, recurring-issue alerts, IOPS metrics, WebSockets, notifications, more platforms, and more slash commands.

---

## Changelog

In the spirit of Railway's weekly changelog.

### #0001: Week of Nov 23, 2026

**Sturt's Station ships.** A Discord bot streams a support community into a live dashboard, Claude triages every message, and a support engineer on call can work it from a phone.

**Live pipeline.** Messages reach the browser in about a second through a Postgres outbox, LISTEN/NOTIFY and SSE, with gap-free replay and a backfill when the bot boots. Analysis arrives afterwards, so the feed never waits for the AI.

**AI triage.** Haiku classifies intent, sentiment and eight bad-actor labels after a regex pre-filter. Each author has a decaying risk score, follow-ups merge into existing tickets, and 3 deploy reports in 10 minutes raise an incident banner.

**Every question gets a ticket, and community answers get checked.** Sonnet grades each community answer. A confidently wrong answer moves the ticket to the top of its priority and adds a gentle correction to reply assist; a scam aimed at the asker raises it to high priority.

**Reply assist, not auto-reply.** Talking points and a "freshen up" pass on your own draft. Copy-only by design.

**Linear, synced both ways.** Urgent and high tickets become Linear issues on their own, with the Discord conversation, priority and labels attached. Resolve in the dashboard or close in Linear, and the other side follows.

**Talk to an Engineer.** `/engineer` collects a category, urgency and project context, opens a private thread with the member, posts the request with their recent tickets to a staff-only channel, and puts it on the dashboard as a 🛠 ticket (and in Linear when it's urgent or high).

**Engineering docs, in the app.** `/docs` has 13 pages with sequence diagrams and over 300 code references that resolve at build time and open the exact line on GitHub. It includes Getting started, a searchable glossary, and a decisions page that says when each choice should change and what replaces it. If a referenced function moves or is renamed, the build warns and the tests fail.

**Built for your phone.** The dashboard has a bottom Feed/Triage bar and a Discord-style channel drawer you open with ☰ or a swipe, and leaves room for the notch and home bar.

**A simulated Railway community.** Seven persona bots play outage, normal-day and raid scenarios, with scripted fallbacks so a demo works offline.

**Fixes and improvements**
- The classifier prompt went through three versions guided by an eval (label F1 83% → up to 95%). Security reports always get a ticket, and people reporting a scam are never labeled scammers.
- The bot backs off logins in-process after a crash loop used up Discord's daily session-start limit.
- The persona simulator treats refusal-shaped text as a refusal, after the scammer persona posted Claude's refusal into #help.
- The outage scenario's feature fan now reports the outage without also asking for a feature.
- Railway config moved to Infrastructure as Code.
- Added a Playwright e2e suite (31 specs, desktop and mobile) and an interactive QA checklist at `/dev/checklist`, kept in sync with the specs by a test.
- Ticket meta rows wrap cleanly on narrow screens.
- **Support Radar is now Sturt's Station.** The dashboard, docs, Discord bot messages and Linear issues use the new name; new Linear issues get the `sturts-station` label. The repo, the Railway services and their URLs keep `support-radar` for now.
- A 🚨 SCAM ticket now shows the scam message itself under the banner, and the poster's name opens their profile.
- Click anyone in Bad actors for a profile: risk over time, their flagged messages first (with how much each added and why), then everything they've said. Risk history comes from a new ledger table, backfilled from past analyses.
- `/#triage` now works when the dashboard is already open, and switching panes on a phone updates the URL.
- The Timeout button now shows what happened: "Timing out…" while the bot works, then a "⏱ Timed out · 10m left" countdown, or Discord's error with a retry. Before, nothing on the button changed.
- The dashboard now reconnects the live stream itself. Before, a reconnect that got a 502 (for example while the API redeployed) made the browser stop retrying, and the dashboard stayed grey until reloaded. It also notices a connection that died silently, after 45 seconds without a ping.

**Coming up:** see [FUTURE.md](FUTURE.md). Next on the list are helper badges and recurring-issue alerts.
