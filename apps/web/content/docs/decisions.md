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
| Replay | From the `events` table; past 2,000 rows behind, a `resync` frame makes the browser reload its snapshot | A resync becomes routine, or replays get slow | Tune the cap; a retention job |
| Outbox size | Kept forever | Millions of rows, or the replay query slowing | A retention job: keep the longest reconnect window you support |
| Work queue | `FOR UPDATE SKIP LOCKED` | Delayed jobs, priorities, more job types, or a raid starving real questions | pg-boss (still Postgres), then a dedicated queue |
| Analysis throughput | 3 concurrent Claude calls in the bot process | The oldest pending message is regularly more than ~30 s old | A separate analyzer service with replicas |
| Database connections | One Postgres, a pool of 10 per process | Total connections near Postgres's `max_connections` (100 by default) | PgBouncer for queries, direct connections kept for `LISTEN` |
| Discord gateway | One bot process | 2,500 servers (Discord requires sharding), or deploy gaps losing messages | Sharding; a hot standby with leader election |
| Classifier | Regex pre-filter + Claude Haiku on every message | LLM spend becomes a real line item, or there are thousands of labeled real messages | Prompt caching, then a cheap trained first pass with Claude for the hard cases |
| Answer checking | Claude Sonnet, no grounding | A Railway docs index exists, or volume grows | Ground answers in retrieved docs; a cheaper first pass |
| Edit history | Every edit saves the replaced text and its labels | Revisions table in the millions, or a privacy/retention policy | Retention window; encrypt or drop deleted text after N days |
| Helpers | Score computed on read from checked answers | Thousands of answers a day, or the Helpers tab getting slow | A stored score + ledger, like risk |
| Repeat issues | Grouped by category, title words as hints | One category hides several different problems | Cluster by embedding similarity, LLM-named clusters |
| IOPS | Four numbers from tickets and answers | Staff mostly reply in ticket threads (stored, not yet counted), or there are per-engineer identities | Count a staff reply in the thread; per-engineer metrics with Discord login |
| Notifications | Browser notifications while the dashboard is open | On-call people need alerts with the tab closed, or on their phone | Web Push (service worker + server sender), then PagerDuty/Slack routing |
| Ticket scope | Every question becomes a ticket; the bot offers docs first | Most questions get solved by the links | Hide self-served tickets from the queue by default |
| Discord commands | `/engineer` talks, `/ticket` files, `/e-ticket` turns a talk into a ticket | Engineers forget `/e-ticket` | Offer a draft automatically when a thread goes quiet |
| Self-serve help | Keyword match on a hand-picked docs index + earlier correct answers | Questions often get no match or the wrong page | Search Railway's docs (or embeddings) with Claude picking the best links |
| Organisations | A moderator tags members with an org | Railway accounts can be linked | Org from the linked Railway team |
| Ticket threads | Stored; shown in the ticket drawer to signed-in moderators only, polled every 10 s; never analyzed; links open the Discord app | ~10 moderators with drawers open, polling visible in API load, or scams inside ticket threads | A moderator-authenticated stream; analyze thread messages under the budget guard |
| Unanswered | A Tickets filter: every Active ticket whose card says "no reply" (one shared predicate); any human Discord reply from someone other than the asker, in its thread or with Reply on its message, answers it (unchecked) | Moderators ask for oldest-first more than once a week; a ticket sits in Unanswered >1 h after a visible human reply more than 2×/week; or more than 3 tickets a week are reopened or re-asked after a reply marked them "💬 replied" | Sort by waiting time; a first-response timer on the card; count replies only from staff, or check them like community answers |
| Ticket sort | Priority or Newest (by `createdAt`), one setting for all filters, in `localStorage` | Moderators ask for a different order per filter, or to share a sorted view by link, more than once a month | One setting per filter, or the sort in the URL hash |
| Member profiles | Every member name on the dashboard opens their profile; from a ticket it stacks over it | Panels stack three deep often enough that people lose their place | A panel stack with a back button |
| Incident rule | 3 people in 10 minutes | Three reports in ten minutes is normal on a busy day | A per-category baseline (alert on a jump above normal) |
| Moderation | Suggest only; a person acts | Raids outpace moderators | Automatic timeouts only for conclusive floods, reversible and audited |
| Replies | Reply assist, copy-only | Never for AI-written text | Relay human-written replies from the dashboard |
| Moderator auth | Sign in with Discord; moderator = Discord permissions; signed 12 h session | A demotion must take effect immediately | Server-side sessions, or re-check roles on each request |
| Environments | Production on `main`; a PR environment per pull request, with the bot and Linear off | Previews need real Discord traffic | A second Discord app and test server for previews |
| Linear | Automatic for urgent/high; a moderator can create any ticket's issue, assigned to them via Connect Linear | More teams, or a different triage workflow | Route by category; ticket edits synced |
| CI | GitHub Actions runs typecheck + the e2e suite on every PR; both are required to merge, and Railway won't deploy `main` until they pass | A second contributor, or the suite passes ~10 minutes | Required reviews; shard the suite |
| QA checklist | One item per feature; steps behind a labelled "Steps (N)" button, with "Expand all steps" | Testers ask for a link to one item more than once a month, or the list passes ~200 items | `#SR-0NN` deep links; group or split the page |
| Changelog | One entry per merged PR; the days before PRs stay one entry per day | Several PRs a day make the page hard to scan, or most PRs are one-line fixes | A weekly digest grouping PRs, like Railway's |
| Docs anchors | A repeated heading gets `-1`, `-2` like GitHub | A shared link lands on the wrong entry, or a page passes ~10 repeats of one heading | Ids prefixed with their entry (`0005-fixes-and-improvements`) |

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

- **Today:** a reconnecting browser sends the last id it saw; the API replays everything after `id − 100` ([[apps/api/src/stream.ts#const REPLAY_OVERLAP = 100|REPLAY_OVERLAP]], for transactions that commit out of id order), at most [[apps/api/src/stream.ts#const MAX_REPLAY = Number|MAX_REPLAY = 2000]] rows, collapsed per object. Rows are never deleted.
- **Why:** the outbox already exists for NOTIFY, so it doubles as the replay log at no extra cost.
- **Too far behind:** past 2,000 rows the API sends one `resync` frame instead, and the browser reloads its snapshot and carries on from the newest id ([[apps/web/src/store.ts#const resync = async|resync()]]). Until 2026-12-01 it replayed the oldest 2,000 and silently dropped the rest.
- **What it costs:**
  - **A resync is a full reload** of tickets, bad actors and the open channel: a few hundred milliseconds and a reset scroll position.
  - **The overlap is a safety margin, not a guarantee:** a transaction that stays open while more than 100 later events commit could still be skipped.
  - **The table grows forever.**
- **Change when:**
  - resyncs become routine (log them): lower the cap if replays are slow, raise it if resyncs are frequent and snapshots are heavy;
  - any long-running transaction writes events;
  - `events` reaches millions of rows, or the replay query shows up as slow.
- **Move to:**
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

## Community

### Edit history

- **Today:** an edit copies the text it replaces into [[packages/shared/src/schema.ts#export const messageRevisions|message_revisions]], with the labels and reason that version had, before overwriting `messages.content` ([[apps/bot/src/ingest.ts#export async function ingestEdit|ingestEdit()]]). A delete keeps the row and its last text. Editing or deleting a flagged message adds 8 risk once per message ([[packages/shared/src/taxonomy.ts#export const BEHAVIOR_SIGNALS|BEHAVIOR_SIGNALS]]). Only moderators can read old versions and deleted text (`GET /api/messages/:id/history` needs the admin token).
- **Why:** "post a scam, edit it into something harmless once it's been seen" and "delete the insult" are the two classic ways to hide from moderators. Copy-on-edit keeps `messages` the fast current view (the feed never joins history) and costs one insert per real edit, which is rare. Discord also fires updates for embed unfurls; those don't change the text, so they save nothing and no longer cost a re-analysis.
- **What it costs:** deleted text is kept indefinitely, which is a privacy cost: people delete things they regret. The +8 can't tell remorse from evasion.
- **Change when:** a retention or privacy policy applies (GDPR erasure requests, a community rule that deleted means gone); the revisions table reaches millions of rows; moderators report the +8 flagging people who simply apologised.
- **Move to:** a retention window (purge revisions and deleted text after, say, 30 days, unless the message was flagged); per-signal weights tuned from moderator feedback; only count "edited after flag" when the new version is no longer flagged.
- **Effort:** small.

### Helpers: computed on read

- **Today:** the Helpers tab and profiles compute each person's score from `ticket_replies` on every request ([[apps/api/src/hydrate.ts#async function helperRows|helperRows()]]): correct +1, partial +½, incorrect −1, each halving every 14 days ([[packages/shared/src/taxonomy.ts#export const HELPER_POINTS|HELPER_POINTS]]). At 2.5 with at least 3 correct answers, the person is suggested for the Helper role. A moderator grants it (a `grant_role` moderator action the bot carries out); it's never automatic.
- **Why:** checked answers are few (one per answer a model graded), so one grouped query is cheap, and there's no second copy of the score to keep in step. A 14-day half-life (risk uses 24 hours) because being reliably right is built over weeks, and a wrong answer should cost as much as a right one earns.
- **What it costs:** the query scans the window on every load; there's no history chart like risk has; the score only sees answers the checker linked to a ticket, so help in threads or DMs doesn't count.
- **Change when:** thousands of checked answers a day, or the Helpers query shows up in database load; moderators want to see how someone's helpfulness changed over time; the role is granted to people the community doesn't consider helpers (tune the threshold).
- **Move to:** a stored score plus a ledger, exactly like risk (`risk_events` is the template). Count reactions or "this helped" buttons from the asker as a second signal.
- **Effort:** small.

### Repeat issues by category

- **Today:** Trends groups the last 30 days of tickets by category against a per-category threshold ([[packages/shared/src/taxonomy.ts#export const RECURRING_THRESHOLDS|RECURRING_THRESHOLDS]]: 5 for billing and account, 8 otherwise), and lists the title words that keep coming up ([[apps/api/src/hydrate.ts#export async function trends|trends()]]).
- **Why:** categories already exist on every ticket, the result is explainable ("11 database tickets, threshold 8"), and title words are a free hint at the specific problem. Spotting the repeat is the point: users should never have to reach out for support.
- **What it costs:** one category can hide several unrelated problems (Postgres connection strings and backups are both "database"); words miss synonyms; a fixed threshold ignores how busy the server is.
- **Change when:** a category is over threshold but its tickets don't share a problem; there are enough tickets that per-category thresholds should scale with volume; product and docs teams want this as a weekly report rather than a tab.
- **Not built:** recording fixes and estimating "tickets avoided". It was built on 2026-12-01 and removed the same day: Railway's post doesn't name it, and the estimate rested on an assumption (the old rate would have continued) nobody could check.
- **Move to:** cluster ticket summaries by embedding similarity and have Claude name each cluster; thresholds as a share of all tickets; a weekly digest posted to Slack or Linear with links to the example tickets.
- **Effort:** medium for clustering, small for the rest.

### IOPS: what "human interactions" means here

- **Today:** [Support Engineering is Engineering](https://blog.railway.com/p/support-engineering-is-engineering) talks about increasing "the IOPS between human interactions" without defining a metric. The Trends tab defines four, over the last 7 days ([[apps/api/src/hydrate.ts#export async function iops|iops()]]): median minutes from a ticket opening to its **first human response** (a linked community answer or a staff thread, whichever is first); the share of tickets answered **within an hour** (red under 50%, amber under 80%, green from 80%); checked **answers per day** and the share graded wrong; and tickets **resolved per day**.
- **Why:** each is computed from data the system already has, and each moves the right way when support gets better: more and faster human contact.
- **What it costs:** staff replies inside ticket threads are stored (for the [drawer](#ticket-threads-in-the-drawer)) but not counted yet, so a thread counts only when it's opened; there's one shared admin token, so nothing is per engineer.
- **Change when:** support engineers mostly reply in threads (ticket-thread messages are already stored: count a staff reply there as a response); there's Discord login (per-engineer conversations and response times); the numbers are used for decisions (store a daily snapshot so they have a history and a chart).
- **Move to:** count ticket-thread replies from members with a staff role; a nightly `iops_daily` row per metric; a weekly digest alongside repeat issues.
- **Effort:** small for snapshots and for counting thread replies.

### Notifications in the browser, not push (yet)

- **Today:** each viewer turns on browser notifications from 🔔 in the header and picks kinds (incidents, urgent tickets, scams aimed at someone, engineer requests, wrong answers, bad actors), saved in their browser. Bad actors don't need a ticket: it fires when someone new is marked, or when someone's risk goes back over the flag threshold, judged against their previous risk decayed to now. The dashboard fires them from state transitions on the stream ([[apps/web/src/notify.ts#export function noticesBetween|noticesBetween()]]); a snapshot load is the baseline, so opening the page never replays old news. Each notification has a tag, so several open tabs replace one notification instead of stacking.
- **Why:** it reuses the live stream that already exists, needs no server changes, no keys and no stored subscriptions, and covers the common case: an on-call engineer with the dashboard open in a background tab.
- **What it costs:** nothing arrives with the tab closed or the laptop asleep; preferences don't follow you to another browser; there's no escalation if nobody looks.
- **Change when:** on-call people need alerts with the dashboard closed or on their phone; there's more than one person on call (route by rota); an alert must be acknowledged.
- **Move to:** Web Push: a service worker, a `push_subscriptions` table with each viewer's preferences, and a sender that listens to the outbox and applies the same `noticesBetween` rules server side (the function is pure for this reason). Then PagerDuty or Slack for escalation.
- **Effort:** medium.

## Support workflow

### Ticket scope

- **Today:** every question becomes a ticket, how-tos included at low priority, and the bot immediately offers docs and earlier answers on it ([self-serve help](#self-serve-help-before-a-human)). "✅ That solved it" closes the ticket; "🙋 I still need help" raises it.
- **Why:** a ticket for every question means none goes unanswered unnoticed, and gives answer checking something to attach to. The offer means the queue empties itself of the questions the docs already answer, and the ones left are the ones that need a person.
- **What it costs:** tickets the docs will solve still appear for a moment; an asker who never clicks leaves a `📚 docs sent` ticket in the queue.
- **Change when:** most offers end in "solved" (then hide `offered` tickets from the queue for, say, 30 minutes and only surface them if nobody clicks).
- **Move to:** a grace period before a ticket counts, and auto-escalation when an offer goes unanswered.
- **Effort:** small.

### Discord commands: talk, file, or both

- **Today:** `/engineer` opens a private thread with the member and the engineer role and creates no ticket. `/ticket` creates a ticket with a private reply and no thread. `/e-ticket`, run inside an `/engineer` thread, has Claude write (or rewrite) a ticket from the conversation and the member's messages from the day before ([[apps/bot/src/e-ticket.ts#export async function handleETicketCommand|handleETicketCommand()]]).
- **Why:** until 2026-12-01 both commands made a form, a thread and a ticket, so members couldn't tell them apart. Splitting them gives each one job: a person now, or a request in the queue. A conversation becomes a ticket only when someone in it decides it needs tracking, and the ticket is written from what was actually said rather than the first form. Claude writes it because the engineer is mid-conversation and the thread is the source; the result is posted in the thread so the member sees it.
- **What it costs:** a conversation nobody runs `/e-ticket` on never reaches the dashboard, so IOPS and Trends don't count it. Each `/e-ticket` is one Sonnet call (about a cent; budget-guarded, with a no-LLM fallback). `/ticket` requests have no Discord thread until staff open one.
- **Change when:** `/engineer` threads regularly end with no ticket while the problem needed one (check `engineer_threads` where `ticket_id` is null), or members ask where their `/ticket` went.
- **Move to:** the bot offering an `/e-ticket` draft when a thread goes quiet for an hour; a `/ticket` status command.
- **Effort:** small.

### Self-serve help before a human

- **Today:** on a new ticket the bot replies with up to three Railway docs pages and two earlier correct answers ([[apps/bot/src/self-serve.ts#export async function findHelp|findHelp()]]). Docs come from a hand-picked index of 23 pages, each link checked against docs.railway.com, matched by whole-word keywords plus a bonus for the ticket's category ([[packages/shared/src/railway-docs.ts#export function matchDocs|matchDocs()]]). Earlier answers are past tickets in the same category sharing two title words, whose community answer was graded correct. Skipped for urgent tickets, `/engineer` requests and questions over 30 minutes old.
- **Why:** Railway's support ideal is that users shouldn't need to reach out at all; the next best thing is the answer arriving before a person has to type it. Keywords cost nothing, add no latency, never hallucinate a URL and explain themselves ("matched postgres, DATABASE_URL"). Earlier answers reuse what the community already got right, and only checked-correct ones are offered.
- **What it costs:** keywords miss synonyms and phrasing ("my db won't connect" has no keyword); the index has to be kept up to date by hand; a bot reply in a public channel is one more message.
- **Change when:** questions regularly get no match or the wrong page (look at how often askers press "I still need help"); the docs change shape (re-check the links); the index passes ~50 pages.
- **Move to:** search Railway's docs (their search API or an embeddings index of the pages) for candidates, then one cheap Claude call to pick the best two and say why, still under the LLM budget guard. Track solved/escalated per page to prune bad matches.
- **Effort:** small to grow the index; medium for search plus Claude.

### Organisations (mocked)

- **Today:** a moderator tags a member with their customer organisation from the profile ([[apps/web/src/components/AuthorProfile.tsx#function OrgEditor|OrgEditor]], stored in `authors.org`), picking an org already in use or typing a new one. Tickets show "🏢 Acme Rockets", and a ticket's drawer lists the organisation's other open tickets.
- **Why:** one problem often involves several people from one team: one reports it, a colleague adds detail an hour later. Seeing them together stops two engineers working the same outage for one customer. Real organisations need Discord linked to Railway accounts, which is out of reach for a demo, so a moderator sets it.
- **What it costs:** it's manual and only as good as the moderator's knowledge; one org per person; nothing checks it.
- **Change when:** Discord members can be linked to Railway accounts (the org comes from their Railway team, read-only); orgs need plan or spend context; one person works for several customers. For the org picker ([[apps/api/src/index.ts#app.get("/api/orgs"|GET /api/orgs]], a `group by` over every member): add an index on `authors.org`, or cache the list, once `authors` passes ~50k rows or `/api/orgs` p95 goes over 100 ms; replace the chips with a server-side typeahead past ~50 distinct orgs.
- **Move to:** a `/link` command with Railway OAuth, an `organizations` table synced from Railway, and org-level priority (a Pro team's outage outranks a hobby question).
- **Effort:** large, and needs Railway's cooperation.

### The incident rule

- **Today:** 3 different people with tickets in the same category within 10 minutes ([[apps/bot/src/tickets.ts#const INCIDENT_AUTHORS|INCIDENT_AUTHORS]]), with deploy, build and networking counted together.
- **Why:** with no real traffic there's no baseline to compare against. A fixed rule is easy to explain, and one outage gets described three different ways.
- **What it costs:** on a busy server, 3 reports in 10 minutes happens on a normal day, so the banner fires with nothing wrong.
- **Change when:** there are a few weeks of real ticket history, and the banner fires more than about once a week without a real incident.
- **Move to:** a per-category baseline. Count tickets per category per hour, and alert when the current hour is well above normal for that hour of the week. Cross-check against Railway's status page.
- **Effort:** small; a query and a threshold.

### Messages to members: a DM and the audit reason

- **Today:** timeout, ban and Helper role take an optional message from the profile's Moderate box. The bot uses it as the reason in Discord's audit log and DMs it to the member ([[apps/bot/src/mod-actions.ts#async function tell|tell()]]). For a ban the DM goes first, because afterwards the bot and the member share no server.
- **Why:** Discord's own timeout and ban reasons are only visible to moderators in the audit log, so on their own the member never learns why. A DM is the only way the bot can tell them, and saving it as the reason keeps one record for both.
- **What it costs:** members can block DMs from server members, so it's best effort ("DM not delivered" in the result); there are no templates, so moderators type each message.
- **Change when:** moderators keep typing the same few messages (add saved templates); delivery matters (fall back to a post in a private thread when the DM fails); there's an appeals process (link to it in the ban DM).
- **Move to:** a `mod_templates` table picked from a dropdown; a private-thread fallback using the same code as `/engineer`.
- **Effort:** small.

### Open ticket thread adds the moderator who clicked

- **Today:** after opening (or reusing) a ticket's thread, the bot adds the moderator who pressed the button ([[apps/bot/src/mod-actions.ts#async function addModerator|addModerator()]]), taken from the action's `requested_by`. If a request arrives for a ticket that already has a thread, that requester is added to it. An archived thread is unarchived first. Only a Discord user id can be added; an admin-token action adds nobody. A failed add (they left the server, the thread was deleted) is reported in the result and doesn't fail the action.
- **Why:** without it, a private `/ticket` thread was invisible to the moderator who opened it, and a public thread in a channel they don't follow (e.g. #deployments) never showed up in their thread list. Adding them is one API call and makes "Open thread" mean "open it for me". The dashboard hides the button once a thread exists, so the already-exists branch is only a safety net (two near-simultaneous clicks); it costs one fetch and adds that requester too. Clicks on an existing thread's links join the moderator through a separate `join_thread` action, which adds them only if they aren't in it ([App links, not websites](#app-links-not-websites)).
- **What it costs:** Discord posts a "<bot> added <moderator> to the thread" line, so the member sees who picked it up; moderators who only wanted to start the thread for someone else still get added.
- **Change when:** moderators ask to open threads on behalf of a colleague (add an "assign to" picker), or the member-facing "added" lines are judged noise (more than one per thread, regularly).
- **Move to:** an assignee on the ticket, with the bot adding the assignee instead of the clicker.
- **Effort:** small.

### Ticket threads in the drawer

- **Today:** a ticket's Discord thread is mirrored into `messages` ([[apps/bot/src/threads.ts#export async function ticketThreadParent|ticketThreadParent()]]): only threads some ticket points at, only under watched channels, with `parent_channel_id` set and `analysis_status = 'skipped'`. They show in the ticket drawer's **Thread** section, to **signed-in moderators only**, and nowhere else: not in the feed, the channel list, the header counts, profiles or the flood check. `GET /api/messages` answers 401 for a thread's id without a moderator's token, and the public SSE stream drops thread rows ([[apps/api/src/hydrate.ts#export async function publicMessageById|publicMessageById()]]). Because `EventSource` can't send a bearer token, the signed-in drawer loads the thread when it opens, polls every 10 seconds while open, and has a "Refresh" button. When a ticket gets its thread, and on boot for tickets active in the last 14 days, the bot reads the thread's last 100 messages. The drawer's Discord links open the Discord app (`discord://`), with "in browser" as a fallback.
- **Why:** moderators were bouncing to Discord just to read what had been said on a ticket; the drawer is where they decide what to do next. A ticket thread can be a private conversation (a `/ticket` or `/e-ticket` request) while the dashboard is public to watch, so the content stays behind sign-in. Polling is the smallest way to do that without a second, authenticated stream. Keeping threads out of the feed keeps the feed what it is, the public channels at a glance. Not analyzing them keeps LLM spend flat: thread messages are a back-and-forth with staff in a space moderators already watch, where a scam or a troll is rare and would be seen by the staff member in the thread.
- **What it costs:** a scam or abuse posted inside a ticket thread gets no label, no risk and no alert. New thread messages reach the drawer up to 10 seconds late, and each open drawer costs one request every 10 seconds. Watchers who aren't signed in see only the Discord links. Thread messages count toward nothing except the ticket's answer state (a human reply marks it "💬 replied", see [Unanswered](#unanswered-is-a-ticket-filter)); IOPS still ignores staff replies in threads. One extra lookup on `tickets` (no index on `discord_thread_id`) per message in any thread under a watched channel, and per `GET /api/messages`. An archived or deleted thread is read once per process and not retried.
- **Change when:** more than about 10 moderators keep drawers open at once, or thread polling shows up in API request volume or database load, or moderators ask for threads to be instant (move to a moderator-authenticated stream); a scam, troll or spam message is reported inside a ticket thread more than once a month (analyze them: drop the `skipped` default for thread rows and let the analyzer's claim include them, with the thread as context); messages in non-ticket threads under watched channels pass a few hundred a day (cache ticket thread ids in the bot, or index `tickets.discord_thread_id`).
- **Move to:** a moderator-authenticated stream: a short-lived signed stream token from a moderator route, passed as `?token=` to a second SSE endpoint that also sends thread rows (or a `fetch`-based SSE client that can send the header); analysis for thread messages behind a flag, using the same budget guard; IOPS counting a staff reply in the thread as the first human response.
- **Effort:** small for each; the authenticated stream is the largest (a token route, a filtered hub subscription, and a second `EventSource` in the store).

### App links, not websites

- **Today:** every Discord and Linear link on the dashboard opens the desktop app: [[apps/web/src/components/AppLinks.tsx#export function AppLink|AppLink]] turns `https://discord.com/…` into `discord://-/…` and `https://linear.app/…` into `linear://…`, and puts a small "in browser" link to the website right after it. Phones and tablets ([[apps/web/src/components/AppLinks.tsx#export function isPhoneOrTablet|isPhoneOrTablet()]], by user agent) get the https link, opened in a new tab, and no "in browser". "Open ticket thread in Discord" remembers the click (for that ticket, for 15 seconds: [[apps/web/src/components/Panels.tsx#const OPEN_IN_APP_WITHIN_MS|OPEN_IN_APP_WITHIN_MS]]) and, when `ticket.changed` brings the new thread's link, sends the page to `discord://…` once ([[apps/web/src/components/AppLinks.tsx#export function openInApp|openInApp()]]); on a phone it doesn't, and the "✓ Thread open in Discord ↗" link is there in every case. Signed in, a click on an existing thread's link (the badge, its "in browser", "Open in Discord ↗" in the Thread section, "Open the conversation ↗") also sends `POST /api/tickets/:id/open-thread` in the background, without delaying the link. For a ticket that has a thread the API queues a `join_thread` action (nothing for the admin token, which has no Discord account), and the bot adds the moderator only if they aren't in the thread yet ([[apps/bot/src/mod-actions.ts#async function joinThread|joinThread()]]). Audit shows a join only once the bot added them or failed to: an unfinished `join_thread` is left out of `GET /api/mod-actions` and the stream ([[apps/api/src/hydrate.ts#const isUnfinishedJoin|isUnfinishedJoin]]), and one that changed nothing is deleted.
- **Why:** moderators work in the Discord and Linear desktop apps, and a website tab means another sign-in and a second copy of Discord. On production the thread button never opened anything: the API only queues the request (`202`), the bot makes the thread a moment later, and the drawer then showed a plain "✓ Thread open in Discord" label, not a link. Opening from the click itself isn't possible because the thread's id doesn't exist yet; after 15 seconds an app opening by itself would be a surprise (and browsers block it anyway), and a drawer switched to another ticket must not open the first one's thread. A second moderator clicking the badge of a private `/ticket` thread landed on a thread they couldn't see, so the link joins them; skipping the Audit row when they're already in it keeps Audit to things that changed in Discord. On a computer a custom scheme without the app does nothing, so the website stays one click away. On a phone the https links already open the installed app (universal links on iOS, app links on Android), while `discord://` without the app is an "address is invalid" error in Safari, so phones keep https.
- **What it costs:** browsers let a page open an app only for a few seconds after a click (Chrome's user activation lasts about 5 seconds), so if the bot takes longer to make the thread, the app doesn't open by itself and the moderator clicks "✓ Thread open in Discord ↗". Chrome and Edge ask "Open Discord?" the first time. Without the app, the main link on a computer silently does nothing, which reads as broken until you notice "in browser". User-agent sniffing misses odd devices (a phone browser asking for the desktop site gets custom schemes). Every signed-in click on a thread link is a request, a `mod_actions` row and a Discord member lookup by the bot, even when the moderator is already in the thread; the add happens a moment after Discord opens, so a private thread can show "no access" for a second. A moderator added this way stays in the thread until they leave it.
- **Change when:** thread-link clicks pass a few hundred a day (cache "already a member" per moderator and thread in the bot, or skip the request when this moderator has a `done` action on the ticket); moderators complain about being added to threads they only wanted to glance at (join only from the badge, or only for private threads); in SR-102, or in moderators' reports, the app doesn't open by itself after "Open ticket thread in Discord" on more than about 1 in 5 tries (the bot is slower than the click's activation window: make the bot store the thread id before it posts the greeting, or have the API wait for the mod action); a moderator reports clicking an app link that did nothing more than once a month (detect a missing app: fall back to the website when the page is still focused about 1.5 seconds after the click); Discord or Linear changes its URL scheme (SR-102 fails on a computer with the app); someone without the apps becomes a regular dashboard user (make the website the main link for them, with a remembered preference).
- **Move to:** a per-moderator "Open links in: app / browser" setting kept in `localStorage`; the focus-and-blur check to fall back to the website automatically; the bot setting `discord_thread_id` right after `startThread`, before the greeting and adding the moderator, so `ticket.changed` arrives sooner.
- **Effort:** small for each.

### Unanswered is a ticket filter

- **Today:** "Unanswered" is a filter in the Tickets tab next to Active and Closed ([[apps/web/src/components/Panels.tsx#const TICKET_FILTERS|TICKET_FILTERS]]): every Active ticket (suggested or open) whose card shows "no reply", whatever its priority or kind and whether or not a thread is open, in the usual ticket order. The card's tag and the filter both decide through [[apps/web/src/components/Panels.tsx#export const showsNoReply|showsNoReply]] (`answer_state` is `unanswered`, or a value the card doesn't recognise, which it also shows as "no reply"). A ticket stops being "no reply" in two ways:
  - **A Discord reply** ([[apps/bot/src/answers.ts#export async function markReplies|markReplies()]]): anything Discord treats as a reply, from a person other than the asker who isn't a bot. That's a message in the ticket's Discord thread, or a message in any channel whose Discord reply reference (`messages.reply_to_discord_id`, Discord's `message.reference`) points at one of the ticket's messages, even one since deleted (looked up through an index on `reply_to_discord_id`). A reply to a message that isn't part of a ticket does nothing, and neither does a forward: Discord gives forwards a reference too, so [[apps/bot/src/ingest.ts#export const replyTarget|replyTarget()]] ignores references of type Forward before anything is stored. The ticket becomes `replied`, shown as "💬 replied". It happens at ingest, in the transaction that stores the message, before analysis and with no Claude call. It also runs when a ticket is created or gains a message (a reply can land before analysis turns the question into a ticket), when a thread is first read (which is how a 🛠 `/e-ticket` ticket arrives already replied to by the engineer), and once on boot over everything already stored, after the thread backfill. It only ever moves `unanswered` to `replied`.
  - **A checked answer:** a message the analyzer classified as an answer (intent `answer`) is linked ([[apps/bot/src/answers.ts#export async function linkAnswer|linkAnswer()]]: a Discord reply to the asker's message, a mention of the asker, or the next answer in the channel within 15 minutes), then checked by Claude ([[apps/bot/src/answers.ts#export async function checkLinkedAnswer|checkLinkedAnswer()]]) and set to `answered`, `unverified` or `wrong_answer`. This path is unchanged. Its verdict always wins: it comes after ingest for the same message, it overwrites `replied`, and `replied` never overwrites a verdict because `markReplies()` only touches `unanswered` rows (Postgres re-checks that condition after waiting for the row lock). A failed or over-budget check only moves `unanswered` to `unverified`, so it never downgrades `replied`.
  Wrong answers aren't in Unanswered; they surface on their cards (⚠️, amber, sorted up within the priority) and light the phone's Triage tab.
- **Why:** it replaced an Unanswered tab with its own message-level rule (replies, mentions or answers within 15 minutes, a minimum age, a 24-hour window). The two disagreed: in production the tab was empty while eight active tickets said "no reply". One source of truth means what a card says and what the filter shows can't drift, it needs no extra endpoint or polling, and it updates live with the ticket stream. The first version (PR #11) still filtered on its own extra condition, no thread opened, and drifted again: in production only the high-priority tickets showed while other Active cards said "no reply". Counting Discord replies is the user's rule: "anything deemed a reply in Discord, thread or original channel, works". Without it, every threaded ticket, and every 🛠 ticket from the moment `/e-ticket` created it, would say "no reply" until closed while an engineer was talking to the member, and a reply in the channel counted only if the analyzer happened to call it an answer. Replies skip the Claude check unless they're also classified as answers: a thread is a conversation with staff, not a community member's answer to grade; short back-and-forth messages ("can you share the deployment id?") would mostly come back `unsure`; and it keeps the rule instant and free. A separate state (`replied`, not `answered`) keeps the card honest: "✅ answered" means a checked, correct answer. The boot sweep leaves `updated_at` alone, because `updated_at` drives loose answer linking, the merge window and the list order: bumping it would make old tickets look fresh, attract stray answers and spend Claude budget checking them.
- **What it costs:** no "waiting Nm" timer and no oldest-first order; a question that never became a ticket can't appear (every question becomes one today, see [Ticket scope](#ticket-scope)). Any human reply counts, even "looking into it" or a reply from another member who isn't staff, so a ticket can leave Unanswered before the problem is addressed. A plain channel message that doesn't use Discord's Reply still counts only if the analyzer classifies it as an answer and the linker attaches it. The simulator's personas are Discord bots, so their replies never count. A deleted reply doesn't put the ticket back. A reply that arrived while the ticket was resolved or dismissed isn't counted if the ticket is reopened. Replies aren't `ticket_replies` rows, so they don't count toward Helpers, reply assist's talking points or the first-response time in IOPS.
- **Change when:** moderators ask for oldest-first more than once a week; or a ticket sits in Unanswered more than 1 hour after a visible human reply more than twice a week (replies going unnoticed: a plain message without Reply); or more than 3 tickets a week are reopened, or re-asked by the same member, after a reply marked them "💬 replied" (a reply that didn't actually help).
- **Move to:** sort the filter by time since the first message and show a waiting timer on the card; widen answer linking; count replies only from staff (the engineer role or a moderator) rather than anyone but the asker, or record them as `ticket_replies` and check them like community answers under the budget guard.
- **Effort:** small.

### Ticket sort: one setting in localStorage

- **Today:** a "Sort tickets" dropdown next to the Tickets filters offers **Priority** (the triage order, the default) and **Newest** ([[apps/web/src/components/ticketSort.ts#export function applyTicketSort|applyTicketSort]]). Newest means most recently *opened*: the ticket's `createdAt`, which the bot sets when it files the ticket from the first message, so it's effectively the time of the question. Ties keep priority order. In Newest the card's time switches to "opened … ago"; in Priority it stays the last activity (`updatedAt`), which is what it showed before. One choice covers Active, Unanswered and Closed, and is kept in this browser's `localStorage` (`radar.ticketSort`, [[apps/web/src/components/ticketSort.ts#export function useTicketSort|useTicketSort]]), the same way the notification preferences and the code-link target are remembered. The filter itself isn't remembered; the sort is. Live updates keep the order because the list is re-sorted from the store on every render.
- **Why:** "show me what just came in" is a different question from "what's most urgent", and moderators want to flip between them without losing their filter. Sorting by creation, not last activity, keeps a card from jumping to the top every time someone replies or a label changes, so the list doesn't reshuffle under the pointer. One setting is less to explain, and localStorage is how this dashboard already remembers per-viewer UI choices; the URL hash is reserved for which pane is open on a phone (`#triage`).
- **What it costs:** in Newest an urgent outage can sit below newer low-priority questions (the URGENT badge and notifications still flag it); a sorted view can't be shared by link; each browser remembers its own choice; no oldest-first or "longest waiting" order.
- **Change when:** moderators ask for a different order per filter (Newest in Unanswered but Priority in Active, say), or to send someone a link to a sorted view, more than once a month; or an urgent ticket goes unnoticed for more than 15 minutes while someone was on Newest.
- **Move to:** one setting per filter (a `Record<TicketFilter, TicketSort>` under the same key), or the sort in the URL hash; pin urgent tickets above Newest.
- **Effort:** small.

### Member profiles open from anywhere

- **Today:** the rule is "if you can read a member's name, it opens their profile" ([[apps/web/src/components/AuthorProfile.tsx#export function AuthorProfile|AuthorProfile]]). One component, [[apps/web/src/components/ui.tsx#export function ProfileName|ProfileName]], renders the name everywhere: feed messages and their reply previews (plus the avatar, kept out of the tab order), ticket cards, the member acted on in Audit, and in the ticket drawer the asker, every message, every community answer and a scam poster. On ticket cards the open-ticket button fills the row and the name is a sibling button beside it, so buttons never nest and the card's button doesn't include the asker's name. From the drawer the profile stacks on top of the ticket: closing it (× or Escape) returns to the ticket, and Escape closes only the top panel. Not linked: moderators in Audit ("by …", not necessarily members), the author line inside message history, and names inside sentences in the drawer (the 🚨 banner's "aimed at …" and the asker in "📚 The bot offered"); the same names are linked a few lines away.
- **Why:** moderators need to tag an ordinary member's organisation and read their history, not only bad actors' and helpers'. Stacking keeps the ticket's reply-assist draft, which is a paid Claude call, and the moderator's place in the ticket.
- **What it costs:** two panels can be open at once; on a phone the profile covers the ticket until it's closed. More tab stops per row (one per name), and a mis-click on a name opens the profile instead of the ticket.
- **Change when:** panels get stacked three deep (a profile opening a ticket opening a profile) often enough that people lose their place, or keyboard users report the extra tab stops slow them down in long lists.
- **Move to:** a panel stack with a back button instead of overlays; a roving tab index in long lists.
- **Effort:** small.

### Moderate a scammer from the 🚨 alert

- **Today:** under each scam message in a 🚨 ticket's red banner, the profile's Moderate box ([[apps/web/src/components/ModPanel.tsx#kinds = ALL_KINDS|ModPanel]]) is aimed at the poster with only ⏱ Timeout and ⛔ Ban, once per poster. It's the same component and the same queued action as the profile, so the ban confirm, lengths, message and result states match. It reads the store's live moderator actions only, like Bad actors; the profile also merges the member's older actions from its own fetch.
- **Why:** a scam aimed at someone asking for help is the moment to act; opening the profile first is an extra panel and a delay. Helper makes no sense for a scammer.
- **What it costs:** a ban or timeout older than the store's moderator-action list doesn't show here; the profile still shows it. A duplicate ban is a no-op in Discord and adds a second Audit row; a timeout on a banned member fails with Unknown Member. The drawer gets taller when several people post scams.
- **Change when:** moderators report timing out someone who was already banned from the alert, or a ticket regularly collects scams from three or more posters.
- **Move to:** fetch the poster's profile actions in the drawer; collapse the boxes behind a "Moderate <name>" button per poster.
- **Effort:** small.

### Moderation stays suggestion-only

- **Today:** the classifier labels; a person times someone out, bans them, grants the Helper role or opens a thread; everything is audited. Ban takes two clicks ("Confirm ban?") because, unlike a timeout, it doesn't wear off.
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

- **Today:** "Sign in with Discord" (OAuth2, scopes `identify guilds`). You're a moderator if you own the server or your roles give Administrator, Manage Server or Timeout Members ([[apps/api/src/auth.ts#export function canModerate|canModerate()]]). The API issues a session signed with `SESSION_SECRET`, valid 12 hours, and every action records who asked. The old shared `ADMIN_TOKEN` remains as a break-glass for scripts, tests and previews.
- **Why:** a shared token can't say who acted and can't be taken from one person. Discord already knows who the moderators are, so the dashboard reuses that: no user table, no passwords, no list to keep in sync. Permissions rather than a named role, so it works on any server without configuration. A signed token rather than a session table keeps it stateless across API replicas. The token comes back in the URL fragment because the API and dashboard are on different domains and cross-site cookies are increasingly blocked.
- **What it costs:** permissions are checked at sign-in, so a demoted moderator keeps access for up to 12 hours; signing one person out early means rotating `SESSION_SECRET` (everyone). The session lives in `localStorage`, readable by any script on the dashboard's origin (the same exposure the admin token had). Discord sign-in needs the redirect URL registered, so PR environments fall back to the admin token.
- **Change when:** a demotion has to take effect immediately, or moderators need different levels (some can time out, only some can ban).
- **Move to:** a `sessions` table (revocable per person) or re-checking the member's roles through the bot on each action; per-action permission checks using the same Discord bits.
- **Effort:** small for revocation; medium for per-action permissions.

### Linear

- **Today:** urgent and high tickets become issues in one team automatically, and status syncs both ways. Exactly-once creation uses conditional updates in Postgres. A moderator can also click **Create Linear issue** on any ticket; if they've connected their Linear account (OAuth, `read` scope, token revoked after looking up who they are), the issue is assigned to them.
- **Why:** every question is a ticket, so syncing them all would flood Linear; urgent and high are what engineering needs to see. The button covers the rest, and assigning it to whoever clicked matches how it's used: "I'll take this one". Linking stores only the Linear user id, so there's no token to leak or refresh.
- **Change when:** more than one engineering team takes these tickets; the team wants a person to decide before an issue is created; ticket edits need to show up in Linear.
- **Move to:** route by category to different teams (a lookup table); assign automatic issues to whoever is on call; sync title and summary edits.
- **Effort:** small for each.

## Operations

### Environments

- **Today:** pushing to `main` deploys production. Each pull request gets a Railway **PR environment**: a temporary copy of the project (its own Postgres, API and dashboard on generated domains), created when the PR opens and deleted when it merges or closes. The API's pre-deploy step migrates the empty database and loads the demo data ([[scripts/seed-preview.ts#const env = railwayEnvironment()|seed-preview.ts]]). The bot and simulator stay offline there and Linear sync is off ([[packages/shared/src/env.ts#export function liveIntegrations|liveIntegrations()]]).
- **Why:** a PR can be clicked through on a real Railway deployment before it reaches production, and reviewers don't need a local setup. The integrations are off because a PR environment copies production's variables: a second bot on the same `DISCORD_TOKEN` would take over production's gateway session (Discord allows one), the simulator would post into the real server, and Linear would get duplicate issues. Guarding in code works whatever Railway copies, and `LIVE_INTEGRATIONS=on` re-enables it for an environment with its own Discord app.
- **What it costs:** previews show seeded data, not live Discord traffic, so bot changes still need testing against the real server after merge. Discord sign-in doesn't work there (the redirect URL isn't registered), so previews use the admin token. Each open PR runs a full copy of the stack, billed by usage while it exists. No staging step: `main` still deploys straight to production.
- **Change when:** bot changes regularly break production after passing review (then previews need a test Discord server), or real users depend on uptime (then staging).
- **Move to:** a second Discord application and test server whose tokens are set on PR environments with `LIVE_INTEGRATIONS=on`; a `staging` environment deployed from a `staging` branch, promoted to production.
- **Effort:** small (Railway configuration plus the Discord app).

### CI and merge gates

- **Today:** [[.github/workflows/ci.yml|ci.yml]] runs `typecheck` and the full Playwright suite (`e2e`) on GitHub Actions for every pull request and every push to `main`. Postgres is a service container on the same port and credentials as `npm run db`. Every Railway service has **Wait for CI** on ([[.railway/railway.ts#checkSuites|checkSuites]]), so a `main` commit deploys only after its checks pass, and a red one never deploys. Branch protection on `main` makes `typecheck` and `e2e` required, so a red PR can't merge. Admins can bypass it to push a fix directly, and Railway still waits for CI on that push.
- **Why:** the suite takes a few minutes, and running it on a laptop before every merge slowed the work down and was easy to skip. There are two gates because each catches what the other can't. Required checks keep `main` green, so a branch cut from it starts from working code. Wait for CI covers what skips a PR (an admin push) and anything that turns red only after merging. Required checks became possible when the repo went public: on a private repo they need GitHub Pro, so at first Railway's was the only gate. The tests run on GitHub Actions, not Railway, because Railway runs services, not jobs. Railway's part is waiting on those checks.
- **What it costs:** about 2 to 3 minutes before a merge and before each production deploy, with e2e split across 3 runners (it was 5 in one). Actions minutes are free on a public repo. Admin bypass means the GitHub gate trusts whoever has admin rights. One automatic retry in CI (`retries: 1`) hides a test that's flaky only occasionally; the GitHub reporter still marks it flaky.
- **Change when:** a second contributor merges PRs (then require one approving review, and turn on "Do not allow bypassing" so admins go through PRs too), the slowest shard passes ~4 minutes (then add a shard, or split the longest spec file: shards divide by file, so one big file sets the pace), the suite passes ~10 minutes or ~200 tests (then add test impact analysis, below), retries become routine (then fix the flaky specs rather than adding retries), or bugs reach production that only show on a real deployment (then test the deployment too).
- **Sharding:** e2e runs as 3 shards, on 3 CI runners and as 3 parallel local runs (`npm run test:e2e:fast`, ~2 min instead of ~4). Each local shard gets its own ports and database from `E2E_SHARD` ([[e2e/constants.ts#export const SHARD|constants.ts]]); inside a shard the tests still run one at a time against one database. The required `e2e` check is a small job that waits for all shards.
- **Not yet: test impact analysis.** Running only the tests a change can affect needs per-test coverage from the browser and the API (most of what the specs exercise is never imported by them, so Playwright's `--only-changed` can't see it), mapped down to the changed functions, with full runs for global files and on every push to `main`. About a day of work, to save a minute or two at 73 tests. Worth it past the trigger above.
- **Move to:** shard Playwright across 2–4 runners (`--shard`), drop specs to a single database per worker for parallelism, and a smoke job triggered by Railway's GitHub deployment status that runs a few specs against the PR environment's URL.
- **Effort:** small for sharding; medium for parallel databases.

### The QA checklist: one item per feature, steps one click away

- **Today:** `/checklist` (also `/dev/checklist`) lists every user-facing feature as an item with a stable `SR-` id, a phase (dashboard or live), its e2e status and numbered steps ([[apps/web/src/checklist/checklist-data.ts#export const CHECKLIST|CHECKLIST]]). Steps are collapsed so the list stays scannable: each row has a labelled **Steps (N)** button (the item's title opens them too), and **Expand all steps** opens every visible item for a full pass. Open steps span the whole row, not just the column beside the ✓ ✕ ! buttons, and long URLs and commands wrap, so they read on a phone ([[apps/web/src/checklist/ChecklistApp.tsx#function Row|Row]]). The search box also matches step text. Which items are open isn't saved; pass / fail / weird marks are, in this browser.
- **Why:** the checklist is how a newcomer verifies the whole product before a demo, and the steps are the part they need. The first version hid them behind a bare "⌄" glyph at the far right, squeezed into a narrow column on phones, so it read as a list of titles. A labelled button with the step count says there's more; expand-all suits a full pass; collapsed by default keeps the ~100 items scannable.
- **What it costs:** two clicks per item, or one long page with everything expanded; no deep link to a single item; open/closed state is lost on reload.
- **Change when:** testers ask for a link to one item more than once a month (then open the item named in the URL hash), the list passes ~200 items (then group by area within sections, or split live and dashboard into separate pages), or an item's steps routinely run past ~8 (then split the item).
- **Move to:** `#SR-0NN` deep links that open and scroll to the item; per-section expand; remembered open state alongside the marks.
- **Effort:** small.

### Changelog entries

- **Today:** the [Changelog](/docs/changelog) has two kinds of entry, newest first. Each merged pull request gets one, headed `PR #N: …`, with the merge date, a link to the PR on GitHub, and its commits; the text comes from the PR's title and description. The history from before PR #1 (2026-11-24 to 2026-12-01, committed straight to `main`) stays as one entry per day, headed `#000N: …` with the date and `###` sections. A change that skips a PR (an admin push) goes into a daily entry for its day. A PR merged into another PR's branch rather than `main` (stacked PRs, like PR #15 and PR #16) has no entry of its own: it's described in the entry of the PR that brought its commits to `main` (PR #14, PR #17), because that's when it shipped.
- **Why:** since PR #1 every change has a PR that already says what it does and why, has been reviewed and passed CI, so one entry per PR is the unit a reader can follow back to the code, the discussion and the checks. The early commits have no PR to point at, and many of them are small, so a day is the natural unit for them. Different headings ("PR #11" against "#0005") make it clear which kind you're reading, and the PR links are what makes the newer entries checkable.
- **What it costs:** an entry per PR is written when the PR merges, and small PRs make thin entries (PR #3 is one paragraph). Several PRs on one day spread a day's story over several entries, which reads less like Railway's narrative style. The entry text is a second copy of the PR description and can drift from it.
- **Change when:** more than ~5 PRs merge on a typical day (the page gets hard to scan; group them into a daily or weekly digest), most PRs are one-line fixes (fold those into a "Fixes and improvements" list under a digest), or someone else starts writing the changelog (then generate the PR entries from the PR descriptions rather than copying by hand).
- **Move to:** a weekly digest like Railway's: a headline section per notable PR, with smaller PRs as bullets, each linking its PR. Generate a draft from `gh pr list --state merged`.
- **Effort:** small.

### Docs heading anchors

- **Today:** the [Changelog](/docs/changelog)'s daily entries each repeat the same `###` headings ("Fixes and improvements" on every day). A repeated heading gets `-1`, `-2` in page order, the way GitHub does it, both in the build ([[apps/web/docs-plugin.ts#export function uniqueSlug|uniqueSlug()]]) and on the rendered page ([[apps/web/src/docs/DocMarkdown.tsx#function rehypeHeadingIds|rehypeHeadingIds()]]), so "On this page" links land on the right entry and React keys stay unique. PR entries have no `###` headings, and their `##` heading carries the PR number, so they never repeat.
- **Why:** before this, every "Fixes and improvements" had the same id: the links all jumped to the first one, and React warned about duplicate keys. The repeated headings are what makes the daily entries read like Railway's, so the ids adapt to the page rather than the page to the ids. GitHub's scheme is the one readers already know, and it needs no changes to the markdown.
- **What it costs:** ids depend on order: if a section with a repeated heading is added above an old one, every id below shifts by one, and a link shared to `#fixes-and-improvements-1` points at a different day. The daily entries are closed history now, so that only happens if a new daily entry is written (an admin push) or an entry gains a section. The same rule lives in two places (the build and the browser), and SR-097 checks they agree.
- **Change when:** someone needs a stable link to an older entry's section (a shared link landing on the wrong entry once is enough), or a page passes ~10 repeats of one heading (the "On this page" list becomes a column of identical names).
- **Move to:** prefix repeated headings with their `##` entry (`0005-fixes-and-improvements`), and collapse each entry's subsections in "On this page" so only the day titles show.
- **Effort:** small.
