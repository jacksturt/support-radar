---
title: Decisions and when to change them
summary: Every major choice with why it was made, what it costs, the measurable signals that mean it should change, what to move to, and how big that move is.
order: 8
---

## How to read this page

Each choice here was right for the project as it stands: one Discord community, a handful of support engineers, a few messages a second at peak, on Railway. Every one of them stops being right somewhere. This page says where, so the decision gets revisited because a number crossed a line, not because a newer technology came along.

Each entry has the same parts:

- **Today:** what the code does.
- **Why:** what made it the right call.
- **What it costs:** what was given up.
- **Change when:** concrete signals, measurable where possible.
- **Move to:** the next step, which is usually not the biggest possible step.
- **Effort:** how much code the move touches, given how it's built today.

## At a glance

| Area | Today | Change when | Next step |
|---|---|---|---|
| Browser transport | SSE + REST | The browser needs to send frequent messages, not just occasional clicks (presence, typing, co-editing) | WebSocket with the same replay |
| Event bus | Postgres outbox + `LISTEN/NOTIFY` | Sustained hundreds of events/sec, commit latency rising with event rate, or dozens of listening processes | Keep the outbox; add a relay into Redis or NATS |
| Hydration | Each API replica hydrates each event | More than ~5 API replicas, or hydration queries showing up in database load | Hydrate once in the relay, publish full payloads |
| Replay | From the `events` table, last 2,000 rows | Browsers can be more than 2,000 events behind | A "resync" signal that makes the browser reload its snapshot |
| Outbox size | Kept forever | Millions of rows, or the replay query slowing | A retention job: keep the longest reconnect window you support |
| Work queue | `FOR UPDATE SKIP LOCKED` | Delayed jobs, priorities, more job types, or a raid starving real questions | pg-boss (still Postgres), then a dedicated queue |
| Analysis throughput | 3 concurrent Claude calls in the bot process | The oldest pending message is regularly more than ~30 s old | A separate analyzer service with replicas |
| Database connections | One Postgres, a pool of 10 per process | Total connections near Postgres's `max_connections` (100 by default) | PgBouncer for queries, direct connections kept for `LISTEN` |
| Discord gateway | One bot process | 2,500 servers (Discord requires sharding), or deploy gaps losing messages | Sharding; a hot standby with leader election |
| Classifier | Regex pre-filter + Claude Haiku on every message | LLM spend becomes a real line item, or there are thousands of labeled real messages | Prompt caching, then a cheap trained first pass with Claude for the hard cases |
| Answer checking | Claude Sonnet, no grounding | A Railway docs index exists, or volume grows | Ground answers in retrieved docs; a cheaper first pass |
| Ticket scope | Every question becomes a ticket | The bot can point people to docs and past threads | Links first; a ticket only when they didn't help |
| Incident rule | 3 people in 10 minutes | Three reports in ten minutes is normal on a busy day | A per-category baseline (alert on a jump above normal) |
| Moderation | Suggest only; a person acts | Raids outpace moderators | Automatic timeouts only for conclusive floods, reversible and audited |
| Replies | Reply assist, copy-only | Never for AI-written text | Relay human-written replies from the dashboard |
| Moderator auth | One shared admin token | More than one moderator, or any real use | Discord login with role checks |
| Linear | Automatic for urgent/high; one team | More teams, or a different triage workflow | Route by category; ticket edits synced |
| Environments | `main` is production | A second contributor or real users | Railway PR environments and a staging environment |

## Transport and events

### SSE to the browser

- **Today:** the browser loads a snapshot over REST, then opens one SSE stream ([[apps/web/src/store.ts#function connect()|connect()]]). Everything the browser does, a moderator action or a scenario run, is an ordinary POST.
- **Why:** almost all traffic goes server → browser. SSE is plain HTTP: it passes Railway's edge and other proxies untouched, needs no library, and its event ids give replay for free.
- **What it costs:** one-way only. The browser's built-in reconnect gives up on some errors, so the store runs its own retry loop. Over HTTP/1.1 a browser allows only about 6 connections per domain, so many dashboard tabs could starve each other (Railway serves HTTP/2, which avoids this).
- **Change when:**
  - a feature needs the browser to *send* frequently: live presence ("Ana is viewing this ticket"), typing indicators, two people editing one reply;
  - the browser sends more than about one message a second per user, where per-request overhead starts to matter;
  - you need binary frames (audio, files).
  Scale alone is *not* a reason. One SSE connection and one WebSocket cost a server about the same.
- **Move to:** WebSocket, using the same resume rule (the client sends the last id it saw when connecting). Presence alone can be done without switching: a small heartbeat POST every 15 s, broadcast over the existing stream.
- **Effort:** medium. [[apps/api/src/stream.ts#export async function subscribe|subscribe()]] doesn't know about HTTP; it takes a `send` function. The replay and ordering logic carry over; the route and the browser store change.

### Postgres as the event bus

- **Today:** every write inserts an `events` row in the same transaction; a trigger calls `pg_notify`; each process holds one `LISTEN` connection ([[packages/shared/src/events.ts#export function listen|listen()]]). Postgres is also the work queue and the replay log.
- **Why:** an event is announced only if its data committed. With a separate broker you write to Postgres and then publish: a crash in between loses the event, and publishing before commit can announce data that then rolls back. It's also one less service to run, secure and explain.
- **What it costs:**
  - **A lock at commit:** each transaction that NOTIFYs takes a database-wide lock as it commits, so those commits happen one at a time. Under heavy write load that becomes the bottleneck.
  - **A connection per listener:** every listening process needs its own dedicated connection, which can't go through PgBouncer's transaction pooling.
  - **Missed notifications aren't redelivered:** a listener that's down misses them and has to catch up from the table.
- **Change when:**
  - sustained event rates reach the hundreds per second: watch commit latency (p99) against event rate, and if commit time climbs as events climb, NOTIFY is the cause;
  - the number of listening processes reaches dozens (each is a permanent connection);
  - events need to reach systems outside this database (another team's service, a data warehouse);
  - you start publishing high-frequency, short-lived signals like presence or typing, where writing a row per signal is waste.
- **Move to:** keep the outbox as the source of truth and add **one relay process** that tails `events` by id and publishes to Redis pub/sub (or Redis Streams or NATS if consumers need their own durable position). Kafka with change data capture (Debezium) only when several independent teams consume the same stream.
- **Effort:** small to medium. Every consumer subscribes through `listen()`, so the relay plus a new `listen()` implementation is most of it. The writers don't change.

### Hydrating once per replica

- **Today:** each API replica turns each event id into a full object (message, author, analysis, ticket) once, and sends that to all of its browsers.
- **Why:** the query cost scales with replicas, not with connected browsers.
- **What it costs:** with N replicas, every event is hydrated N times.
- **Change when:** more than about 5 API replicas, or hydration queries are a noticeable share of database load.
- **Move to:** hydrate once, in the relay above, and publish the full object. Replicas become pure fan-out.
- **Effort:** small once a relay exists.

### Replay and the outbox

- **Today:** a reconnecting browser sends the last id it saw; the API replays everything after `id − 100` ([[apps/api/src/stream.ts#const REPLAY_OVERLAP = 100|REPLAY_OVERLAP]], for transactions that commit out of id order), at most [[apps/api/src/stream.ts#const MAX_REPLAY = 2000|MAX_REPLAY = 2000]] rows, collapsed per object. Rows are never deleted.
- **Why:** the outbox already exists for NOTIFY, so it doubles as the replay log at no extra cost.
- **What it costs:**
  - **Replay past 2,000 events loses data:** a browser further behind than that receives the oldest 2,000 and silently misses the rest.
  - **The overlap is a safety margin, not a guarantee:** a transaction that stays open while more than 100 later events commit could still be skipped.
  - **The table grows forever.**
- **Change when:**
  - a browser can plausibly fall more than 2,000 events behind: a busy server times the longest sleep you expect, e.g. 5 events/sec × 10 minutes = 3,000;
  - any long-running transaction writes events;
  - `events` reaches millions of rows, or the replay query shows up as slow.
- **Move to:**
  - **Resync:** when replay would exceed the cap, send a "resync" event and have the browser reload its snapshot.
  - **Exact ordering:** record each transaction's id (`pg_current_xact_id()`) on the event and only replay rows known to be committed, as change-data-capture tools do.
  - **Retention:** a daily job deleting events older than the longest reconnect window you support (a day is generous). A browser that's been away longer resyncs.
- **Effort:** small for each.

## Processing

### The work queue

- **Today:** messages wait with `analysis_status = 'pending'`; workers claim them with `FOR UPDATE SKIP LOCKED`, woken by the same NOTIFY.
- **Why:** about 15 lines, no dependency, and several workers or replicas can share the queue safely.
- **What it costs:** no priorities, delayed jobs, dead-letter view or fairness. A raid from one spammer delays analysis of real questions queued behind it.
- **Change when:**
  - you need delayed or scheduled jobs (follow up on an unanswered ticket after an hour, a weekly report);
  - more job types join analysis (docs pointers, Linear sync, notifications), each needing its own retries;
  - the oldest pending message during a raid is much older than the median.
- **Move to:** first, fairness inside the claim query (round-robin by author). Then [pg-boss](https://github.com/timgit/pg-boss), which keeps jobs in Postgres and adds scheduling, priorities and dead-lettering. A separate queue (BullMQ on Redis, SQS) only once Redis is already there for other reasons.
- **Effort:** small for fairness; medium for pg-boss, mostly in the analyzer.

### Analysis throughput

- **Today:** the analyzer runs inside the bot process with [[apps/bot/src/analyzer.ts#const CONCURRENCY|CONCURRENCY]] = 3 concurrent Claude calls. At 1–2 s per call that's roughly 1.5–3 messages a second.
- **Why:** one less service, and plenty for one community. The feed never waits for analysis anyway; only the labels arrive later.
- **What it costs:** sustained traffic above that rate builds a backlog, and an analyzer crash takes the gateway down with it.
- **Change when:** the oldest pending message is regularly more than about 30 s old, or analysis work makes the gateway process unstable.
- **Move to:** raise `ANALYZER_CONCURRENCY` first (watch the Anthropic rate limits). Then move the analyzer into its own Railway service with replicas: the `SKIP LOCKED` claim already makes that safe.
- **Effort:** small. The analyzer is already a self-contained module.

### The database

- **Today:** one Railway Postgres. Each process keeps a pool of up to 10 connections ([[packages/shared/src/db.ts#export const pool|pool]]) plus one for `LISTEN`.
- **Why:** one source of truth, one backup, one thing to understand.
- **What it costs:** connections add up. Bot, simulator and N API replicas use about 11 each, so around 7 API replicas reach Postgres's default `max_connections` of 100.
- **Change when:** total connections get near `max_connections`; snapshot reads compete with writes; `messages` or `events` reach tens of millions of rows.
- **Move to:**
  - **PgBouncer:** in transaction mode for ordinary queries, keeping a direct connection for each `LISTEN`.
  - **A read replica:** for snapshot and history reads.
  - **Time-partitioned tables:** for `messages` and `events`.
- **Effort:** small for PgBouncer (connection strings), medium for partitioning.

### The Discord gateway

- **Today:** one bot process holds the only gateway session. On restart it backfills the last 50 messages per channel.
- **Why:** Discord delivers each event to each session, so two bots would ingest everything twice. One process makes that impossible.
- **What it costs:** a single point of failure. During a deploy or crash, anything beyond 50 messages per channel is missed.
- **Change when:**
  - the bot is in 2,500 servers (Discord requires sharding there; this tool is meant for one community, so likely never);
  - deploys or crashes are losing messages, i.e. channels get more than 50 messages during a restart;
  - uptime requirements rule out even a short gap.
- **Move to:** a hot standby with leader election through a Postgres advisory lock: the standby connects only when it takes the lock. Raise the backfill depth first; it's a constant.
- **Effort:** small for backfill, medium for the standby.

## AI

### The classifier

- **Today:** a regex pre-filter catches the obvious cases (floods, copy-paste, known scam patterns) and skips Claude for them; everything else goes to Claude Haiku with structured output. About $0.0003 per message, under a daily budget.
- **Why:** support chat is full of sarcasm, frustration that isn't abuse ("this is f***ing broken") and scams dressed as help. Small sentiment or toxicity models get those wrong, and Haiku also writes the ticket summary in the same call.
- **What it costs:** money per message and a network call per message. 100,000 messages a day is about $30 a day.
- **Change when:**
  - LLM spend becomes a real line item (watch the header's daily spend against the budget);
  - you have thousands of real messages labeled by moderators, enough to train and evaluate a cheaper model;
  - latency matters more than it does now (labels arriving ~2 s late is fine today).
- **Move to:**
  - **Prompt caching** for the system prompt and taxonomy, the cheapest win.
  - **A cheap first pass** (embeddings plus a small trained classifier) that waves through obvious chitchat, with Claude only for the ambiguous rest.
  - **The eval keeps gating every step:** a cheaper model ships only if the scores hold.
- **Effort:** small for caching; medium for a trained first pass (most of the work is labeled data).

### Answer checking

- **Today:** Claude Sonnet grades community answers from its own knowledge of Railway, with an `unsure` option.
- **Why:** a wrong answer that's marked correct is worse than no check, so accuracy matters more than cost, and the volume is low.
- **What it costs:** it can't know new or obscure Railway features, and each check costs Sonnet rates.
- **Change when:** a searchable Railway docs index exists (it arrives with docs pointers); answer volume makes Sonnet's cost noticeable; `unsure` rates rise after Railway ships new features.
- **Move to:** ground the check in retrieved docs passages and cite them in the verdict. Use a Haiku first pass that sends only borderline answers to Sonnet.
- **Effort:** medium, mostly the docs index.

### Risk history as a ledger

- **Today:** `authors.risk_score` is the current score; [[packages/shared/src/schema.ts#export const riskEvents|risk_events]] records each increase with its message, written in the same transaction. The profile chart replays the ledger with the decay formula, so decay itself isn't stored.
- **Why:** the hot path (ranking bad actors, flagging) reads one column, and the history costs one insert per flagged message, which is rare.
- **What it costs:** two places to keep in step (one transaction keeps them so), and the chart assumes the decay formula never changed. History before the ledger existed was rebuilt from analyses, using current weights.
- **Change when:** label weights or the half-life change (store the weights used on each row, or the old history redraws with the new formula); moderators need to reset or adjust someone's score by hand (add an adjustment row type, never edit the score alone); the ledger reaches millions of rows (summarise old rows per day).
- **Move to:** a `kind` column (flag, manual adjustment, appeal) and the weight version on each row.
- **Effort:** small.

## Support workflow

### Ticket scope

- **Today:** every question becomes a ticket, how-tos included at low priority.
- **Why:** nothing else in the system points people to existing answers, so any question without a ticket could go unanswered unnoticed. It also gives answer checking a ticket to attach to.
- **What it costs:** a noisy queue full of questions the docs already answer.
- **Change when:** the bot can point people to docs and past threads itself (see FUTURE.md).
- **Move to:** links first; a ticket for a person only when the asker says the links didn't help, or doesn't respond.
- **Effort:** medium; this is the docs-pointer feature.

### The incident rule

- **Today:** 3 different people with tickets in the same category within 10 minutes ([[apps/bot/src/tickets.ts#const INCIDENT_AUTHORS|INCIDENT_AUTHORS]]), with deploy, build and networking counted together.
- **Why:** with no real traffic there's no baseline to compare against. A fixed rule is easy to explain, and one outage gets described three different ways.
- **What it costs:** on a busy server, 3 reports in 10 minutes happens on a normal day, so the banner fires with nothing wrong.
- **Change when:** there are a few weeks of real ticket history, and the banner fires more than about once a week without a real incident.
- **Move to:** a per-category baseline. Count tickets per category per hour, and alert when the current hour is well above normal for that hour of the week. Cross-check against Railway's status page.
- **Effort:** small; a query and a threshold.

### Moderation stays suggestion-only

- **Today:** the classifier labels; a person times someone out or opens a thread; everything is audited.
- **Why:** a fooled or wrong classifier can only mislabel, never punish someone.
- **What it costs:** during a raid, moderators act one click at a time.
- **Change when:** raids regularly outpace the moderators on shift.
- **Move to:** automatic action only for the pre-filter's *conclusive* cases (floods, third copy-paste), only reversible actions (a short timeout, never a ban), always in the audit log, with a one-click undo.
- **Effort:** small; moderator actions are already rows a process carries out.

### Replies stay human

- **Today:** reply assist gives talking points and polishes the engineer's own draft. There is no send button.
- **Why:** people can tell when nobody read their message. Every reply should be specific to the person and owned by a person.
- **Change when:** never for AI-written text. What can change is *where* a human reply gets sent from.
- **Move to:** relay human-written replies from the dashboard into Discord threads (the `/engineer` next step), still written by the engineer.

### Moderator auth

- **Today:** one shared admin token unlocks moderator actions.
- **Why:** enough to keep a public demo safe from passers-by.
- **What it costs:** the audit log can't say *which* moderator acted, and a leaked token can't be revoked for one person.
- **Change when:** a second moderator, or any real use.
- **Move to:** Discord login, checked against the server's staff roles; the audit log records the person.
- **Effort:** medium.

### Linear

- **Today:** urgent and high tickets become issues in one team automatically, and status syncs both ways. Exactly-once creation uses conditional updates in Postgres.
- **Why:** every question is a ticket, so syncing them all would flood Linear; urgent and high are what engineering needs to see.
- **Change when:** more than one engineering team takes these tickets; the team wants a person to decide before an issue is created; ticket edits need to show up in Linear.
- **Move to:** route by category to different teams (a lookup table); an optional "Send to Linear" button for lower priorities; sync title and summary edits.
- **Effort:** small for each.

## Operations

### Environments

- **Today:** pushing to `main` deploys to production.
- **Why:** one developer, and the e2e suite runs before every push.
- **Change when:** a second contributor joins, or real users depend on it.
- **Move to:** Railway PR environments (a full copy of the stack per pull request), and a staging environment that `main` deploys to first.
- **Effort:** small; it's Railway configuration ([[.railway/railway.ts#export default defineRailway|railway.ts]]).
