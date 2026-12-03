---
title: Live streaming
summary: How a Discord message reaches every open dashboard in about a second — the transactional outbox, the NOTIFY trigger, the per-replica SSE hub, gap-free replay and boot backfill.
order: 10
---

## Design summary

Every write that the dashboard should hear about inserts a row into the **`events` outbox in the same transaction** (§1). A trigger turns each outbox row into a `pg_notify`, which Postgres delivers **only when the transaction commits** (§2). Each API replica keeps one `LISTEN` connection, hydrates each event into a DTO once, and writes it to all of its SSE clients (§3). That's the path below, for a new Discord message.

```sequence
participants: bot=Bot | pg=Postgres | api=API replica | web=Browser
note bot: ingestMessage(): one transaction
bot -> pg: INSERT author, message, events row (message.created)
bot -> pg: COMMIT
note pg: AFTER INSERT trigger on events → pg_notify('radar_events', '281|message.created|9042'), delivered on commit
pg --> api: NOTIFY 281|message.created|9042 (every replica's LISTEN connection)
note api: onEvent(): hydrate once — message + author + analysis + ticket link → MessageDTO
api --> web: SSE frame — id: 281, event: message, data: MessageDTO
note web: reducer upserts the card by id
```

The other half is how a browser joins without missing anything: it fetches a snapshot from `GET /api/snapshot` that includes the newest outbox id, opens the stream from that id, and on reconnect the browser resumes from the last id it saw, so the API replays the gap from the outbox (§4).

## 1. Writing: the outbox

[[packages/shared/src/events.ts#export async function emit|emit()]] inserts `{type, refId}` into `events` and accepts a transaction, so the event is atomic with the write it describes. Ingest is the canonical example: [[apps/bot/src/ingest.ts#export async function ingestMessage|ingestMessage]] upserts the author, inserts the message with `onConflictDoNothing` on the Discord id, and emits `message.created` only if a row was actually inserted. That idempotency is what lets live gateway events and the boot backfill overlap safely.

Event types are a closed union ([[packages/shared/src/events.ts#export type EventType|EventType]]): message created/updated/deleted, `analysis.done`, and author, ticket, incident, channel, mod action and simulator changes. The payload is only ids; consumers always read current state from the tables, so an event can never carry stale data.

Edits and deletes follow the same pattern. [[apps/bot/src/ingest.ts#export async function ingestEdit|ingestEdit]] also resets `analysis_status` to `pending`, because editing a harmless message into a scam is a known way around moderation. [[apps/bot/src/ingest.ts#export async function ingestDelete|ingestDelete]] is a soft delete: the row stays for the audit trail and the feed renders it as deleted.

## 2. Fan-out: NOTIFY

[[packages/shared/drizzle/0001_events_notify_trigger.sql#PERFORM pg_notify|The trigger]] sends `id|type|ref` on the `radar_events` channel. Three properties matter:

- **Commit-only.** A rolled-back transaction never announces itself, so there is no "event for a row that doesn't exist" race.
- **Tiny payload.** Ids only, far under Postgres's 8,000-byte NOTIFY limit.
- **Any number of listeners.** The API replicas, the bot's analyzer and the simulator all `LISTEN` on the same channel and filter by type.

[[packages/shared/src/events.ts#export function listen|listen()]] holds a dedicated connection (pooled connections can't keep a `LISTEN`), reconnects with exponential backoff up to 30 s, and calls `onReconnect` afterwards so callers can catch up on anything missed while disconnected.

## 3. The SSE hub

[[apps/api/src/stream.ts#export function startHub|startHub]] subscribes once per replica. [[apps/api/src/stream.ts#function onEvent(e: RadarEvent)|onEvent]] hydrates **one event at a time** through a promise chain (see "Ordering" below). Hydration maps each event type to a DTO ([[apps/api/src/stream.ts#async function hydrate(type: EventType, refId: string)|hydrate]]): every message-ish event becomes a full `message` frame (author, analysis and ticket link joined in), so the browser has one code path for "upsert this message".

The route itself is [[apps/api/src/index.ts#app.get("/api/stream"|GET /api/stream]]. It prefers the `Last-Event-ID` header over the `since` query parameter, and sends a `ping` event every 20 s: proxies drop idle connections, and the browser uses the pings to notice a connection that died silently (§4). The ping has no `id`, so it doesn't move the browser's resume point.

## 4. Joining and reconnecting: gap-free replay

A browser can't just open the stream: anything committed between "page loaded its data" and "stream connected" would be lost. So joining is a handshake with the outbox id as the bookmark.

```sequence
participants: web=Browser | api=API replica | pg=Postgres
web -> api: GET /api/snapshot
api -> pg: SELECT newest events.id, channels, stats, active incidents
api --> web: snapshot with lastEventId = 280
web -> api: GET /api/stream?since=280
note api: subscribe(): register client (live events queue up), replay events > 280 collapsed per object, then drain the queue
api --> web: replayed frames, then live frames (each with its outbox id)
note web..pg: connection drops — deploy, phone sleeps, proxy timeout
web -> api: GET /api/stream?since=312 (retries with backoff until it opens)
api --> web: only what happened after 312
```

[[apps/api/src/index.ts#app.get("/api/snapshot"|GET /api/snapshot]] returns `lastEventId` (the newest row in `events`) alongside the channels, header stats, active incidents and simulator scenarios. Everything the browser loads afterwards is at least that fresh, so starting the stream at that id can only re-send, never skip.

[[apps/api/src/stream.ts#export async function subscribe|subscribe()]] then closes the window between "snapshot taken" and "stream open":

1. Register the client **first**, with a `pending` queue, so live events that arrive during replay are held, not lost.
2. Read outbox rows after `since − REPLAY_OVERLAP`, remember every id read in `replayed`, and **collapse them per object**: a message created then analyzed is sent once, fully hydrated, at the position of its last change. If there are more than [[apps/api/src/stream.ts#const MAX_REPLAY = Number|MAX_REPLAY = 2000]] rows, send one `resync` frame instead (below).
3. Drain the queue, skipping ids already in `replayed`, and go live in the same synchronous step, so nothing can land between the two.

Because frames carry the outbox id as the SSE `id`, the browser knows the last id it saw, and every reconnect resumes from it: a phone that sleeps for ten minutes gets the missed changes when it wakes.

**The browser reconnects itself** ([[apps/web/src/store.ts#function connect()|connect()]]) rather than relying on `EventSource`'s built-in retry. That retry gives up for good when a reconnect gets a non-200 response, for example a 502 from Railway's edge while the API redeploys, and every open dashboard would sit grey until reloaded. Instead the store:

- reopens the stream on any error with `?since=<last id seen>`, waiting 1 s, 2 s, 4 s… up to 15 s between attempts;
- reconnects at once when the browser fires `online`;
- treats 45 s without any frame or ping as a dead connection and reconnects. Laptop sleep and network switches can leave a socket that never reports an error.

**Too far behind: resync.** A tab that slept through a raid can be thousands of events behind. Replaying them all is slow (each is hydrated), and replaying only the first 2,000 would silently drop the rest, which is what this used to do. Instead the API sends a single `resync` frame whose id is the newest event. The browser reloads its snapshot (tickets, bad actors, moderator actions, then the open channel), holding any live frames that arrive meanwhile and applying them after the snapshot so newer state wins ([[apps/web/src/store.ts#const resync = async|resync()]]), then carries on from that id. [[e2e/feed.spec.ts#SR-070 a tab too far behind|SR-070]] covers it; `REPLAY_MAX` lowers the cap for tests.

Testing tip: DevTools' **Offline** setting doesn't close a stream that's already open, so the dot stays green. See checklist item SR-031 for a way to force a disconnect.

### Ordering, and why replay overlaps

Two different orders are in play, and they don't always agree:

| | Decided when | Used for |
|---|---|---|
| **Outbox id** | At `INSERT`, from a sequence | SSE `id`, `Last-Event-ID`, replay `WHERE id > …` |
| **NOTIFY delivery** | At `COMMIT` | The order the hub hears about events |

**Within one replica, frames go out in delivery (commit) order.** Each NOTIFY handler appends its work to a single promise (`chain = chain.then(…)`), so event B's hydration can't start until A's has been hydrated and sent. Without the chain, every handler would query the database at once and send whenever its query returned, so a fast single-row ticket event could overtake a slower message event that arrived first.

**But commit order isn't always id order.** Two concurrent transactions (the analyzer runs three at once; the API and simulator also write) can commit in the opposite order to their ids:

```text
tx A: INSERT events → id 281 … still working
tx B: INSERT events → id 282 → COMMIT   → NOTIFY 282
tx A:                         COMMIT   → NOTIFY 281
```

A browser that received 282 and then dropped would reconnect with `Last-Event-ID: 282`, and a strict `WHERE id > 282` would never send 281. Two things close that gap:

- **Replay overlaps** by [[apps/api/src/stream.ts#const REPLAY_OVERLAP = 100|REPLAY_OVERLAP = 100]] ids. Re-sent frames are harmless because the browser upserts every object by id. The same overlap covers first connect: `lastEventId` from `/api/snapshot` may already be past an event whose transaction hadn't committed when the snapshot was read.
- **Dedupe after replay uses a set of ids, not a high-water mark.** Comparing live events against "the newest id replayed" would drop a late-committing event with a lower id; `replayed` only skips rows the replay actually read.

[[e2e/feed.spec.ts#SR-031 a reconnect still receives|SR-031]] reproduces this with two real transactions committing out of id order and a `Last-Event-ID` reconnect; it fails with the overlap set to 0.

## 5. The browser store

[[apps/web/src/store.ts#export function useRadar|useRadar]] fetches `/api/snapshot` first (for `lastEventId`), then tickets, risky authors, mod actions and the latest simulator run in parallel, then opens `EventSource(…/api/stream?since=<lastEventId>)` and dispatches each named event into a reducer. Messages are upserted by id and kept sorted by `createdAt` ([[apps/web/src/store.ts#function upsertMessage|upsertMessage]]), so a replayed or re-analyzed message replaces its card in place instead of duplicating it. Channel history loads lazily the first time a channel is opened.

## 6. Boot backfill

When the bot starts, [[apps/bot/src/index.ts#async function backfill(guild: Guild)|backfill]] re-reads the latest 50 messages in every watched channel and runs them through the same idempotent ingest. Messages older than 24 hours when first seen are stored but marked `skipped`, so a restart never spends LLM budget on old history ([[apps/bot/src/ingest.ts#const ANALYZE_MAX_AGE_MS|ANALYZE_MAX_AGE_MS]]).

## Why SSE and Postgres

| Choice | Over | Reason |
|---|---|---|
| SSE | WebSockets, polling | Traffic is server → browser; actions are ordinary POSTs. SSE gives reconnection and `Last-Event-ID` resume for free over plain HTTP, with no library. |
| Outbox + NOTIFY | Redis pub/sub | Transactional (fires only on commit), replayable from the same table, and no extra service. Redis pub/sub is fire-and-forget, so an outbox would still be needed for replay. |
| Hydrate per replica | Hydrate per client | One query per event per replica, however many browsers are connected. |

## When to change this

Full reasoning, costs and migration paths are on [Decisions and when to change them](/docs/decisions#transport-and-events).

- **SSE → WebSocket** when the browser needs to *send* often: presence, typing, co-editing. Not for scale; presence alone can ride on SSE plus a heartbeat POST. [More](/docs/decisions#sse-to-the-browser)
- **Add Redis or NATS behind the outbox** at sustained hundreds of events/sec (watch commit latency against event rate), dozens of listening processes, or events that must leave this database. Keep the outbox; add one relay. [More](/docs/decisions#postgres-as-the-event-bus)
- **Hydrate once instead of per replica** past about 5 API replicas. [More](/docs/decisions#hydrating-once-per-replica)
- **Raise or lower `MAX_REPLAY`** by measuring how long a resync takes against a replay: resync costs a snapshot load (a few hundred ms); replay costs one hydration per object. **A retention job** once `events` reaches millions of rows. [More](/docs/decisions#replay-and-the-outbox)

## Known limits

- **NOTIFY isn't durable on its own.** If a replica's `LISTEN` connection is down, its connected clients miss live events until *they* reconnect and replay.
- **A resync drops the feed's scroll position and the "new" flash** for messages it reloads. It's rare (only after more than 2,000 events), and correct beats smooth.
- **The overlap is a margin, not a proof.** A transaction that stays open while more than 100 later events commit could still be skipped on reconnect. With short analysis transactions that doesn't happen in practice; the rigorous fix is to record each transaction's id (`pg_current_xact_id()`) on the event and only replay rows whose transactions are known to be committed, as change-data-capture tools do.
- **Live delivery is still commit order, not id order.** A connected browser can receive 282 before 281. Nothing depends on id order inside the browser (everything is upserted by id), so this only matters for replay, which the overlap handles.
- **The outbox grows forever.** It needs a retention job (anything older than the longest plausible reconnect window can go).
- **NOTIFY commits one at a time.** Each transaction that NOTIFYs takes a database-wide lock as it commits, so under heavy write load (hundreds of events per second and up) commit latency climbs. A support server is far below that; [when to change it](/docs/decisions#postgres-as-the-event-bus).
- **Only ticket threads are streamed, and only to the ticket drawer.** [[apps/bot/src/index.ts#function isWatchable|isWatchable]] accepts text and announcement channels only, so threads stay out of the feed. A ticket's thread is stored (with the thread's id as its channel) but **not streamed**: the stream is public and a ticket thread can be private, so [[apps/api/src/stream.ts#async function hydrate(type: EventType, refId: string)|hydrate]] drops `message` events for rows with a `parent_channel_id`. Signed-in moderators read threads in the ticket drawer, which polls the moderator-only `GET /api/messages` every 10 seconds ([Discord bot → Ticket threads](/docs/discord-bot#ticket-threads)).
