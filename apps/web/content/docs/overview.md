---
title: Architecture overview
summary: How the four services and one Postgres fit together, the path a Discord message takes to the browser, and where each system lives in code.
order: 0
---

Support Radar is four services sharing one Postgres database: a **Discord bot** that is the only process holding a gateway session, a stateless **API** that serves snapshots and a live SSE stream, a static **web** dashboard, and a **simulator** that plays persona bots into the server. Postgres is more than storage here: it is also the event bus (an outbox table plus `LISTEN/NOTIFY`), the work queue for analysis (`FOR UPDATE SKIP LOCKED`) and the replay log for reconnecting browsers. This page is the map; each linked doc goes deep on one system.

> **Code references.** Chips like [[apps/api/src/stream.ts#export function startHub|startHub]] open that exact line. A reference stores a file and a stable piece of text; the line is looked up when the site is built, so references follow the code as it moves. On the deployed site they open GitHub at the commit that was built. In local dev you can switch them to open in VS Code or Cursor. A red chip means the anchor text no longer exists; a banner at the top of the page lists any that have drifted, and the e2e suite fails on them.
>
> **Reflects `main` at:** `610360b` (2026-11-28).

## The services

| Service | Code | Stack | Replicas | Owns |
|---|---|---|---|---|
| `bot` | `apps/bot` | discord.js 14 on tsx | exactly 1 | The gateway session, message ingest, the analysis worker, moderator actions, `/engineer` |
| `api` | `apps/api` | Hono on tsx | N | REST snapshot, SSE stream, admin actions, reply assist, Linear sync and webhook |
| `web` | `apps/web` | React 19, Vite, Tailwind 4 | N | The dashboard and these docs (static files) |
| `simulator` | `apps/simulator` | discord.js 14 | 1 | Seven persona bot logins and the scenario player |
| shared | `packages/shared` | Drizzle, zod | – | Schema and migrations, taxonomy, outbox helpers, LLM client and budget, DTOs, personas |

The bot must be a single replica because Discord allows one gateway session per token ([[.railway/railway.ts#numReplicas: 1|numReplicas: 1]]). Everything else that touches Discord goes *through* the bot as a database row, never by opening a second session.

## One message, end to end

This is the spine of the product; every other system hangs off it.

```sequence
participants: d=Discord | bot=Bot | pg=Postgres | api=API (N) | web=Browser
d -> bot: messageCreate (gateway)
note bot: one transaction: upsert author · insert message (analysis_status=pending) · insert events row
bot -> pg: COMMIT
note pg: AFTER INSERT trigger → pg_notify('radar_events', 'id|type|ref'), delivered on commit only
pg --> api: NOTIFY (ids only)
note api: hydrate once (message + author + analysis + ticket), fan out to every SSE client on this replica
api --> web: event: message
pg --> bot: NOTIFY wakes the analyzer
note bot: claim row (SKIP LOCKED) · pre-filter · Claude Haiku · risk · ticket · incident · answer check
bot -> pg: COMMIT analysis + events row (analysis.done)
pg --> api: NOTIFY
api --> web: event: message (now labeled)
```

The important property is in the middle: **the AI never sits in front of the feed.** The message reaches the browser on the first NOTIFY; analysis is a second event that re-sends the same message with labels attached. If Claude is slow, rate-limited, over budget or down, messages still stream.

## Where each system lives

| System | Entry point | Doc |
|---|---|---|
| Ingest and live stream | [[apps/bot/src/ingest.ts#export async function ingestMessage|ingestMessage]] → [[packages/shared/drizzle/0001_events_notify_trigger.sql#CREATE TRIGGER events_notify|events_notify trigger]] → [[apps/api/src/stream.ts#export async function subscribe|subscribe]] → [[apps/web/src/store.ts#export function useRadar|useRadar]] | [Live streaming](/docs/streaming) |
| AI triage | [[apps/bot/src/analyzer.ts#export function startAnalyzer|startAnalyzer]] → [[apps/bot/src/classify.ts#export async function classify|classify]] | [Analysis pipeline](/docs/analysis) |
| Tickets and incidents | [[apps/bot/src/tickets.ts#export async function upsertTicket|upsertTicket]] | [Analysis pipeline](/docs/analysis) |
| Community answer checking | [[apps/bot/src/answers.ts#export async function linkAnswer|linkAnswer]] | [Answers and reply assist](/docs/answers-and-assist) |
| Reply assist | [[apps/api/src/assist.ts#export async function suggestPoints|suggestPoints]] | [Answers and reply assist](/docs/answers-and-assist) |
| Moderator actions, `/engineer` | [[apps/bot/src/mod-actions.ts#export async function runModAction|runModAction]], [[apps/bot/src/engineer.ts#export async function handleEngineerModal|handleEngineerModal]] | [Discord bot](/docs/discord-bot) |
| Linear | [[apps/api/src/linear.ts#export async function syncTicket|syncTicket]], [[apps/api/src/linear.ts#export async function handleWebhook|handleWebhook]] | [Linear sync](/docs/linear) |
| Dashboard | [[apps/web/src/App.tsx#export function App|App]] | [Dashboard](/docs/dashboard) |
| Simulator and eval | [[apps/simulator/src/index.ts]], [[apps/bot/eval/run.ts]] | [Simulator and eval](/docs/simulator-and-eval) |
| Deploy | [[.railway/railway.ts#export default defineRailway|railway.ts]] | [Operations](/docs/operations) |

## Design principles

| Principle | Consequence in the code |
|---|---|
| Humans reply, AI assists | No send button anywhere; moderator actions are rows a person requests ([[apps/api/src/index.ts#async function requestModAction|requestModAction]]). |
| The feed never waits for the AI | Ingest and analysis are separate transactions with separate events. |
| Boring infrastructure | One Postgres is the store, bus, queue and replay log. No Redis, broker or queue library. |
| Cheap by default | A regex pre-filter before Claude, Haiku for volume, Sonnet only where accuracy matters, and a hard daily budget ([[packages/shared/src/llm.ts#export class BudgetExceededError|BudgetExceededError]]). |

## Running locally

| Task | Command |
|---|---|
| Postgres (embedded, no Docker) | `npm run db` (port 5433, data in `.pgdata/`) |
| Schema | `npm run migrate` |
| Demo data without Discord | `npm run seed` |
| Everything | `npm run dev` (api :8787, web :5173, bot, simulator) |
| Dashboard only | `npm run dev -w @radar/api` and `npm run dev -w @radar/web` |
| Tests | `npm run test:e2e` (Playwright), `npm run eval` (classifier, ~$0.03) |

[Contributing](/docs/contributing) covers the full edit → verify loop, including how to write these docs.
