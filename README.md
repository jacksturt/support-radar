# 📡 Sturt's Station

> **Read first: [my journey](https://web-production-53dfcafc.up.railway.app/docs/journey)**, a hand-written account of how and why I built this, in my own words.
>
> **Then the [QA checklist](https://web-production-53dfcafc.up.railway.app/checklist)**: every feature, with exact steps to test it by hand.
>
> **Start with the in-app docs: [web-production-53dfcafc.up.railway.app/docs](https://web-production-53dfcafc.up.railway.app/docs)** (locally http://localhost:5173/docs, or **📖 Docs** in the dashboard header). They're the full, current reference: architecture, every system with links to the exact lines of code, getting started, operations, decisions with "when to change them", a glossary and the changelog. A test checks that every code link still resolves. This README is the short version.

A Discord bot streams a support community's messages into a live web dashboard, with AI triage on top. Each message shows up in the browser within about a second. A moment later it gains an intent tag, a sentiment bar and, when warranted, bad-actor labels. Questions become tickets, community answers get checked, and when several people report the same problem at once the dashboard raises a possible-incident banner. People reply; the AI never does.

Built for the Railway Senior Support Engineer take-home. The brief was a bot that streams messages through a back-end into a front-end. I built that, then made the demo server behave like a real support community so the tool has something realistic to work on.

**Live:** [dashboard](https://web-production-53dfcafc.up.railway.app) · [docs](https://web-production-53dfcafc.up.railway.app/docs) · [QA checklist](https://web-production-53dfcafc.up.railway.app/checklist) · [API health](https://api-production-ea6c4345.up.railway.app/healthz)

**Access:** anyone can watch the dashboard. Acting on it (resolve, open a thread, time out, ban) needs **Sign in with Discord** as a moderator of the demo server; ask me for an invite.

| Where | What |
|---|---|
| [`/docs`](https://web-production-53dfcafc.up.railway.app/docs) | The engineering docs, in the app. Start with [Architecture overview](https://web-production-53dfcafc.up.railway.app/docs/overview) or [Getting started](https://web-production-53dfcafc.up.railway.app/docs/getting-started). Source: [`apps/web/content/docs/`](apps/web/content/docs) |
| [`/checklist`](https://web-production-53dfcafc.up.railway.app/checklist) | The QA checklist: every user-facing feature as an item with a stable `SR-` id. Click an item (or its **Steps** button) for numbered steps with the exact buttons to press. Marks save in your browser |
| [`/docs/changelog`](https://web-production-53dfcafc.up.railway.app/docs/changelog) | What shipped, and when |
| [`/docs/decisions`](https://web-production-53dfcafc.up.railway.app/docs/decisions) | Every major choice: why, what it costs, the measurable signal that means it should change |
| [SUPPORT-RADAR.md](SUPPORT-RADAR.md) | Features, data model and decisions log on one page |
| [FUTURE.md](FUTURE.md) | What I'd build next |
| [e2e/README.md](e2e/README.md) | The Playwright suite: running it, isolation, gotchas |
| [CLAUDE.md](CLAUDE.md), [.claude/](.claude/README.md) | Rules and agents for building this with Claude Code |

---

## What it does

| | |
|---|---|
| **Live feed** | Every watched channel over SSE, grouped under its Discord categories. Edits and deletes update in place; replies show their parent; unread dots on other channels; a "N new messages ↓" pill when you've scrolled up. A reconnecting tab replays what it missed from the outbox, with no gaps or duplicates. |
| **AI triage** | A regex pre-filter, then Claude Haiku, label each message: intent, sentiment from -1 to 1, and bad-actor labels (Mean, Harassment, Hate/racist, Scammer, Spammer, Self-promo, NSFW, Violent/extremist) with a confidence. The AI never sits in front of the feed: if Claude is slow, down or over budget, messages still stream. |
| **Bad actors and profiles** | Each author has a risk score that halves every 24 hours; above 25 they're flagged. Any member's name opens their profile: risk over time, flagged messages first with the reason, every message, checked answers, moderator actions and their organisation. |
| **Tickets** | Every question becomes a ticket (how-tos as low priority), and follow-ups merge into it. Sorted by priority (a scam aimed at the asker counts as high; within a priority 🚨 scam, 🛠 engineer, 🙋 needs a human, then a wrong answer) or by **Newest**. Filters: **Active**, **Unanswered** (every active ticket still tagged "no reply", any priority) and **Closed**. A Discord reply from anyone but the asker, in the ticket's thread or with Reply on its message, flips the card to "💬 replied". |
| **Ticket threads in the drawer** | Once a ticket has a Discord thread, signed-in moderators read it in the ticket drawer's **Thread** section (refreshed every 10 s). Thread messages are stored but never analyzed and never shown in the feed. |
| **Community answer checking** | An answer linked to a ticket is checked by Claude Sonnet: ✅ correct, ◐ partly right, ⚠️ looks wrong, ❔ can't verify. A confident wrong answer is worse than none, so it lifts its ticket within its priority and shows on an amber card. |
| **Docs before a human** | The bot replies to a question with matching Railway docs pages and earlier answers that were checked correct. **✅ That solved it** closes the ticket; **🙋 I still need help** raises its priority and notifies the team. |
| **Incident detection** | Three people reporting deploy, build or networking problems within 10 minutes raise a "Possible incident" banner. |
| **Insights** | **Helpers** ranks members whose answers check out and suggests a Helper role. **Trends** shows repeat issues per category over 30 days and the "IOPS between human interactions": first human reply time, share answered within an hour, answers and resolutions per day. |
| **Moderation** | From the dashboard: open a Discord thread for a ticket (the moderator who clicked is added), time out (1 minute to 1 week), ban, grant the Helper role, with an optional message the bot DMs to the member. All carried out by the bot and recorded in the **Audit** tab under the moderator's name. Bans follow Discord. Every version of an edited or deleted message is kept for moderators. Nothing happens automatically. |
| **Sign in with Discord** | Whoever can moderate the Discord server (owner, Administrator, Manage Server or Timeout Members) can act on the dashboard. A shared `ADMIN_TOKEN` remains for scripts, tests and previews. |
| **Discord commands** | **`/engineer`** opens a private thread with the member and the engineer role (a conversation, no ticket). **`/ticket`** files a request straight onto the dashboard with a private reply offering docs. **`/e-ticket`**, inside an `/engineer` thread, has Claude write a 🛠 ticket from the conversation; running it again updates it. |
| **Linear** | Urgent and high tickets become Linear issues automatically, and status syncs both ways through a signed webhook. A moderator can create an issue from any ticket, assigned to them once they've connected Linear. |
| **Reply assist** | Talking points, then a "freshen up" pass on *your own* draft, shown as a diff. Copy-only: there is no send button. [Why](#why-reply-assist-and-not-auto-replies). |
| **Open in the apps** | Discord and Linear links open the desktop or mobile apps, with an "in browser" link next to each. "Open ticket thread in Discord" opens the thread itself once the bot has made it. |
| **Also** | Browser notifications by kind (incidents, urgent tickets, scams, wrong answers, bad actors), organisations on members and tickets, a phone layout with a bottom Feed / Triage bar and a channel drawer, and a persona simulator: seven bot accounts act out **Outage morning**, **Normal day** and **Raid** on demand. |

### Why reply assist and not auto-replies

In my first-round interview I was asked what one thing I'd change about support. My answer was being on the receiving end of AI auto-responses, cookie-cutter emails and phone robots: you can tell when nobody read your message. So this project deliberately doesn't draft replies. **Suggest talking points** gives 3–5 short notes (what they need, what to check, how to pitch it); the engineer writes the reply in an empty box; **Freshen up** polishes *their* draft without adding facts or boilerplate; and there's no send button, so a person posts it and a person owns it. That's slower than an auto-reply, on purpose. More in [Answers and reply assist](https://web-production-53dfcafc.up.railway.app/docs/answers-and-assist).

## How it works

```mermaid
flowchart LR
  D[Discord gateway] -->|messages, edits, deletes, commands| B["bot<br/>(1 replica)"]
  B -->|INSERT row + outbox event, one transaction| PG[(Postgres)]
  PG -->|"LISTEN/NOTIFY<br/>(ids only)"| A["api<br/>(N replicas)"]
  A -->|SSE| W[web]
  W -->|REST: snapshot, moderator actions| A
  B -.->|"analyzer claims rows<br/>FOR UPDATE SKIP LOCKED"| PG
  B -->|classify| C[Claude Haiku]
  A -->|reply assist| S[Claude Sonnet]
  A <-->|issues + webhook| L[Linear]
  PG -->|NOTIFY| SIM[simulator]
  SIM -->|7 persona bots| D
```

Four services and one Postgres on Railway. **`apps/bot`** holds the only Discord gateway session (one replica: Discord allows one per token); it stores messages, runs the analysis worker and carries out moderator actions. **`apps/api`** (Hono) serves the snapshot, the SSE stream, moderator actions, reply assist and the Linear sync; it's stateless, so it scales. **`apps/web`** is React 19 + Vite + Tailwind 4, plus `/docs` and `/checklist`. **`apps/simulator`** runs the persona bots. **`packages/shared`** holds the Drizzle schema, taxonomy, outbox helpers, LLM client and budget guard.

Postgres is the store, the event bus (an `events` outbox whose trigger calls `pg_notify` on commit), the work queue (`SKIP LOCKED`) and the replay log for reconnecting browsers. No Redis, no broker. A hard `DAILY_LLM_BUDGET_USD` cap (default $1) stops every Claude call; classification costs about $0.0003 a message. Details: [Architecture overview](https://web-production-53dfcafc.up.railway.app/docs/overview), [Live streaming](https://web-production-53dfcafc.up.railway.app/docs/streaming), [Analysis pipeline](https://web-production-53dfcafc.up.railway.app/docs/analysis).

## Running locally

Node 22+. No Docker: `npm run db` runs a real Postgres through [`embedded-postgres`](https://github.com/leinelissen/embedded-postgres). The dashboard alone needs no accounts or keys:

```bash
npm install
cp .env.example .env         # the defaults are enough for the dashboard
npm run db                   # terminal 1: Postgres on :5433, leave it running
npm run migrate
npm run seed                 # demo data: an outage, a scam, a troll, a spammer, a billing problem
npm run dev -w @radar/api    # terminal 2: API on :8787
npm run dev -w @radar/web    # terminal 3: dashboard on :5173 (/docs, /checklist)
```

The full setup (your own Discord server and bot, Claude, persona bots, Linear, Sign in with Discord) and every environment variable are in [Getting started](https://web-production-53dfcafc.up.railway.app/docs/getting-started). **Use your own test bot:** never run the bot or simulator locally with the production `DISCORD_TOKEN` / `PERSONA_TOKENS`; two processes on one token race for every message and slash command.

## Testing

| Command | What |
|---|---|
| `npm run typecheck` | Every workspace |
| `npm run test:e2e:fast` | The Playwright suite (84 tests in 20 spec files) as 3 shards side by side, about 2 minutes. Each shard (`E2E_SHARD=N`) gets its own API and web ports and its own database |
| `npm run test:e2e` | The same suite in one process, about 4 minutes. `npx playwright test -g SR-014` runs one check |
| `npm run eval` | Classifier and answer-checker eval against labeled fixtures; needs `ANTHROPIC_API_KEY`, costs about $0.03 |

Both need `npm run db` running. The e2e suite drives a real browser against the real API and Postgres; tests write message rows and outbox events the way the bot does, so the NOTIFY → SSE → browser path is the production one. Discord, Claude, Linear and Railway are what the **live** items in the [QA checklist](https://web-production-53dfcafc.up.railway.app/checklist) cover. A spec covering a checklist item starts its title with the item's id, and `e2e/checklist.spec.ts` fails if the two disagree.

**CI** ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs typecheck and the e2e suite on every pull request and push to `main`, with e2e split across 3 runners (`--shard=i/3`, each with its own Postgres). `typecheck` and `e2e` are required checks, so a red PR can't merge.

## Deploying

The project is defined as code in [`.railway/railway.ts`](.railway/railway.ts) (Railway Infrastructure as Code): one Postgres and four services built from this repo. `main` is production: every push redeploys, and every service has Railway's **Wait for CI**, so a commit deploys only once its checks pass. Each pull request gets a Railway PR environment with seeded demo data, where the bot, the simulator and Linear stay off. Migrations run as the api's pre-deploy step, so a failed migration blocks the deploy. Watch patterns rebuild only the services whose code changed, so a dashboard change doesn't restart the Discord bot. First-time setup, configuration and the runbook: [Operations](https://web-production-53dfcafc.up.railway.app/docs/operations).

## Building with Claude Code

[`CLAUDE.md`](CLAUDE.md) holds the hard rules (never run the bot on production tokens, `main` is production, keep the LLM budget guard) and the definition of done: code, a checklist item, an e2e spec, docs with a "when to change" trigger, env vars kept in sync. Four agents in [`.claude/agents/`](.claude/agents) work to it: **test-runner** runs the suites (never edits), **reviewer** checks a diff against the rules, **feature-builder** builds a feature end to end on a branch, and **live-qa** checks production against the live checklist items (observes only). **`/feature <what>`** chains them: build, then test and review in parallel, with up to two fix rounds. A hook blocks starting the bot locally and pushing to `main`. See [`.claude/README.md`](.claude/README.md).

## Alternatives considered

The first plan was WebSocket + Redis. Two swaps came out of planning, and each has a written trigger for switching back ([decisions](https://web-production-53dfcafc.up.railway.app/docs/decisions)):

| Considered | Chosen | Why | Switch back when |
|---|---|---|---|
| **WebSocket** between api and browser | **SSE** + REST for actions | Traffic is almost all server → browser; the browser reconnects and resumes from the last event it saw (`?since=`), and the api replays the gap from the outbox | The browser needs to send frequent messages (presence, typing, co-editing) |
| **Redis pub/sub** (or a broker) to fan events out | **Postgres outbox + `LISTEN/NOTIFY`** | The event is written in the same transaction as the message, so nothing is lost between "saved" and "published", and the outbox doubles as the replay log; one less service to run | Sustained hundreds of events/sec, or dozens of listening processes: keep the outbox, add a relay into Redis/NATS |
| **Polling** a REST endpoint from the browser | Push over SSE | Messages should appear as they're posted, without a poll interval or wasted requests | Never for the feed (the drawer's private Thread section does poll, because SSE can't carry a sign-in token) |
| **Discord webhooks / interactions only** | A gateway bot | Only the gateway delivers every message, edit and delete as it happens | n/a: the gateway is required to read a channel |
| **A job queue** (BullMQ, pg-boss) for analysis | `FOR UPDATE SKIP LOCKED` on the messages table | One table, no extra service, safe with several workers | Delayed jobs, priorities or more job types: pg-boss (still Postgres) |
| **An LLM on every message** | Regex pre-filter first, then Claude Haiku, under a daily budget | Floods and copy-paste spam are caught for free; a hard spend cap | LLM spend becomes a real line item: prompt caching, then a trained first pass |

## Known problems

- **One gateway session.** If the bot is down, the restart backfills only the last 50 messages per channel.
- **The outbox grows forever.** It needs a retention job; a tab more than 2,000 events behind reloads its snapshot instead of replaying.
- **The LLM gets things wrong.** Labels sit behind a 0.6 display threshold and the dashboard only suggests, but the eval set is small and written by one person. Prompt injection is mitigated (escaped, delimited input), not solved; a fooled classifier can mislabel, never punish.
- **Answer checking only knows what the model knows about Railway,** and linking answers to questions is heuristic, so "Unanswered" depends on it.
- **Moderator access is all or nothing,** and a session can't be revoked before its 12 hours are up.
- **Privacy.** Message text goes to a third-party LLM and is soft-deleted, not erased. A real deployment needs retention rules and secret redaction.
- **"Unanswered" is a heuristic.** A ticket counts as answered when an answer is linked to it or someone other than the asker replies in Discord (in its thread, or with Reply on its message). A helpful message that does neither leaves it tagged "no reply".
- **Threads stay out of the feed.** A ticket's thread shows only in its drawer, to signed-in moderators, polled every 10 s; other threads aren't ingested.

What would change each of these, and when: [Decisions](https://web-production-53dfcafc.up.railway.app/docs/decisions).

## Repo tour

```
apps/bot/src/        gateway, ingest, pre-filter, classifier, analyzer, tickets, answer checking,
                     self-serve help, /engineer /ticket /e-ticket, moderator actions, bans, setup-server
apps/bot/eval/       labeled fixtures and the scorer (npm run eval)
apps/api/src/        Hono routes, SSE hub and replay, hydration, auth, reply assist, Linear sync
apps/web/src/        dashboard (App.tsx, store.ts, components/), docs/ (the /docs app), checklist/
apps/web/content/docs/  the docs pages, with [[path#needle]] code references
apps/simulator/src/  persona bots and the scenario player
packages/shared/src/ Drizzle schema, taxonomy, events, LLM client and budget, personas
packages/shared/drizzle/  SQL migrations (additive only)
e2e/                 Playwright specs, one SR- id per check
scripts/             embedded Postgres, demo seed, parallel e2e runner
.railway/railway.ts  Railway Infrastructure as Code
```

npm workspaces, not pnpm: Node 26 no longer ships corepack. Railway's Railpack builds them the same way.
