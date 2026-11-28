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

The other half is how a browser joins without missing anything: it fetches a snapshot from `GET /api/bootstrap` that includes the newest outbox id, opens the stream from that id, and on reconnect `EventSource` sends `Last-Event-ID` so the API replays the gap from the outbox (§4).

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

[[apps/api/src/stream.ts#export function startHub|startHub]] subscribes once per replica. [[apps/api/src/stream.ts#function onEvent(e: RadarEvent)|onEvent]] hydrates **sequentially** through a promise chain, so clients receive events in commit order even though hydration is async. Hydration maps each event type to a DTO ([[apps/api/src/stream.ts#async function hydrate(type: EventType, refId: string)|hydrate]]): every message-ish event becomes a full `message` frame (author, analysis and ticket link joined in), so the browser has one code path for "upsert this message".

The route itself is [[apps/api/src/index.ts#app.get("/api/stream"|GET /api/stream]]. It prefers the `Last-Event-ID` header over the `since` query parameter, and writes a `: ping` comment every 20 s because proxies drop idle connections.

## 4. Joining and reconnecting: gap-free replay

A browser can't just open the stream: anything committed between "page loaded its data" and "stream connected" would be lost. So joining is a handshake with the outbox id as the bookmark.

```sequence
participants: web=Browser | api=API replica | pg=Postgres
web -> api: GET /api/bootstrap
api -> pg: SELECT newest events.id, channels, stats, active incidents
api --> web: snapshot with lastEventId = 280
web -> api: GET /api/stream?since=280
note api: subscribe(): register client (live events queue up), replay events > 280 collapsed per object, then drain the queue
api --> web: replayed frames, then live frames (each with its outbox id)
note web..pg: connection drops — deploy, phone sleeps, proxy timeout
web -> api: EventSource reconnects with Last-Event-ID: 312
api --> web: only what happened after 312
```

[[apps/api/src/index.ts#app.get("/api/bootstrap"|GET /api/bootstrap]] returns `lastEventId` (the newest row in `events`) alongside the channels, header stats, active incidents and simulator scenarios. Everything the browser loads afterwards is at least that fresh, so starting the stream at that id can only re-send, never skip.

[[apps/api/src/stream.ts#export async function subscribe|subscribe()]] then closes the window between "snapshot taken" and "stream open":

1. Register the client **first**, with a `pending` queue, so live events that arrive during replay are held, not lost.
2. Read outbox rows after `since` (capped at [[apps/api/src/stream.ts#const MAX_REPLAY = 2000|MAX_REPLAY = 2000]]) and **collapse them per object**: a message created then analyzed is sent once, fully hydrated, at the position of its last change.
3. Drain the queue, skipping anything at or below `replayedThrough`.

Because frames carry the outbox id as the SSE `id`, the browser's `EventSource` tracks the last id it saw and sends it on every automatic reconnect: a phone that sleeps for ten minutes gets exactly the missed changes when it wakes.

## 5. The browser store

[[apps/web/src/store.ts#export function useRadar|useRadar]] fetches `/api/bootstrap` first (for `lastEventId`), then tickets, risky authors, mod actions and the latest simulator run in parallel, then opens `EventSource(…/api/stream?since=<lastEventId>)` and dispatches each named event into a reducer. Messages are upserted by id and kept sorted by `createdAt` ([[apps/web/src/store.ts#function upsertMessage|upsertMessage]]), so a replayed or re-analyzed message replaces its card in place instead of duplicating it. Channel history loads lazily the first time a channel is opened.

## 6. Boot backfill

When the bot starts, [[apps/bot/src/index.ts#async function backfill(guild: Guild)|backfill]] re-reads the latest 50 messages in every watched channel and runs them through the same idempotent ingest. Messages older than 24 hours when first seen are stored but marked `skipped`, so a restart never spends LLM budget on old history ([[apps/bot/src/ingest.ts#const ANALYZE_MAX_AGE_MS|ANALYZE_MAX_AGE_MS]]).

## Why SSE and Postgres

| Choice | Over | Reason |
|---|---|---|
| SSE | WebSockets, polling | Traffic is server → browser; actions are ordinary POSTs. SSE gives reconnection and `Last-Event-ID` resume for free over plain HTTP, with no library. |
| Outbox + NOTIFY | Redis pub/sub | Transactional (fires only on commit), replayable from the same table, and no extra service. Redis pub/sub is fire-and-forget, so an outbox would still be needed for replay. |
| Hydrate per replica | Hydrate per client | One query per event per replica, however many browsers are connected. |

## Known limits

- **NOTIFY isn't durable on its own.** If a replica's `LISTEN` connection is down, its connected clients miss live events until *they* reconnect and replay. Replay is capped at 2,000 events.
- **The outbox grows forever.** It needs a retention job (anything older than the longest plausible reconnect window can go).
- **Postgres NOTIFY tops out** at a few thousand events per second. A support server is orders of magnitude below that.
- **Threads aren't streamed.** [[apps/bot/src/index.ts#function isWatchable|isWatchable]] accepts text and announcement channels only, which keeps ticket threads and `/engineer` threads out of the feed.
