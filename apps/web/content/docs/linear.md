---
title: Linear sync
summary: Urgent and high tickets become Linear issues automatically and stay in step both ways — exactly-once creation across API replicas, follow-ups as comments, state mapping, and the signed webhook.
order: 50
---

## Design summary

[[apps/api/src/linear.ts#export async function syncTicket|syncTicket()]] runs in every API replica on each `ticket.changed` event. An **urgent or high** ticket without an issue gets one via `issueCreate`. Once an issue exists, follow-ups merged into the ticket become comments, and dashboard status changes move the issue between workflow states. Changes made in Linear come back through a **signed webhook** handled by [[apps/api/src/linear.ts#export async function handleWebhook|handleWebhook()]]. Two columns make this safe: a **claim** written with a conditional `UPDATE`, so only one replica calls Linear, and **`linear_state_type`**, the issue's last known state, so a change never bounces back and forth.

```sequence
participants: bot=Bot (analyzer) | pg=Postgres | api=API replicas | lin=Linear
bot -> pg: new urgent ticket + ticket.changed
pg --> api: NOTIFY (every replica)
note api: claim: UPDATE tickets SET linear_state_type='creating' WHERE linear_issue_id IS NULL AND linear_state_type IS NULL — one replica wins
api -> lin: issueCreate (title, description with quoted Discord messages, priority, labels, Todo)
lin --> api: id, identifier RAI-n, url, state
api -> pg: store issue + state · ticket.changed → dashboard shows ◆ RAI-n
note lin: engineer moves RAI-n to Done
lin -> api: POST /webhooks/linear (Linear-Signature)
api -> pg: linear_state_type=completed, status=resolved · ticket.changed
note api: sync sees desired state == stored state → no outbound call
```

## 1. Scope and switch

- **Which tickets.** Automatically, only `urgent` and `high` ([[apps/api/src/linear.ts#const SYNCED_PRIORITIES|SYNCED_PRIORITIES]]). Every question becomes a ticket, so syncing lower priorities would flood Linear with how-tos the community already answered. Any other ticket gets one when a moderator clicks **Create Linear issue** (section 6).
- **When.** A ticket gets an issue when it's created at, or merged up to, one of those priorities while still `suggested` or `open`.
- **Off switch.** Disabled unless `LINEAR_API_KEY` and `LINEAR_TEAM_KEY` are set ([[apps/api/src/linear.ts#export const linearEnabled|linearEnabled]]); the e2e suite and local dev run with it off.

## 2. Creating the issue

[[apps/api/src/linear.ts#async function createIssue(ticket: Ticket,|createIssue()]]:

- **Claims first.** The conditional update only succeeds if there's no issue and no claim yet. Exactly one replica proceeds; the others get zero rows back and return.
- **Builds the body.** Summary; category, priority and reporter; a link to the dashboard; then every source message quoted, with timestamp and a link to the exact Discord message ([[apps/api/src/linear.ts#async function messageBlock(|messageBlock()]], using `GUILD_ID`).
- **Maps priority** to Linear's scale ([[apps/api/src/linear.ts#const LINEAR_PRIORITY|LINEAR_PRIORITY]]: urgent 1, high 2) and sets the team's first `unstarted` state (Todo).
- **Labels** it `sturts-station` plus the ticket category, creating labels that don't exist yet ([[apps/api/src/linear.ts#async function labelId(name: string)|labelId()]]).
- **On failure** releases the claim and stores `linear_error`, so the next change or the sweep retries.

Team id, workflow states and labels are fetched once and cached ([[apps/api/src/linear.ts#async function getTeam()|getTeam()]]). Calls are plain GraphQL over `fetch` ([[apps/api/src/linear.ts#async function gql|gql()]]) with the personal API key; no SDK.

## 3. Keeping it in step

| Change | Where it starts | What happens |
|---|---|---|
| Follow-up merged into the ticket | Analyzer appends a message id | [[apps/api/src/linear.ts#async function commentNewMessages(ticket: Ticket)|commentNewMessages()]] claims the range by advancing `linear_synced_messages` from its old value, then posts the new messages as one comment |
| Resolve / Dismiss / reopen in the dashboard | `POST /api/tickets/:id/status` | [[apps/api/src/linear.ts#async function syncState(ticket: Ticket)|syncState()]] moves the issue to the first `completed` / `canceled` / `unstarted` state |
| Done / Canceled / Duplicate in Linear | Webhook | Ticket becomes `resolved` / `dismissed` |
| Any open state in Linear on a closed ticket | Webhook | Ticket reopens (`open` if it has a Discord thread, else `suggested`) |

[[apps/api/src/linear.ts#function desiredStateType(|desiredStateType()]] is where loops are prevented: given the ticket's status and the stored issue state, it returns the state Linear *should* move to, or `null` if the current one already fits. The webhook writes the new state into `linear_state_type` **in the same transaction** as the status change, so the `ticket.changed` it emits finds nothing to do. Outbound moves claim by compare-and-set on the same column, so the echoing webhook is recognized as "no change".

## 4. The webhook

`POST /webhooks/linear` ([[apps/api/src/index.ts#app.post("/webhooks/linear"|route]]) sits outside `/api/*` and its bearer auth; it trusts the signature instead. [[apps/api/src/linear.ts#export function verifyWebhook|verifyWebhook()]] computes HMAC-SHA256 of the **raw body** with `LINEAR_WEBHOOK_SECRET`, compares it to `Linear-Signature` in constant time, and rejects deliveries whose `webhookTimestamp` is more than 5 minutes off, so a captured request can't be replayed later. Only `Issue` `update` events are acted on; comments and everything else are acknowledged and ignored.

## 5. Catching up

Each replica processes Linear work through a single promise chain ([[apps/api/src/linear.ts#export function startLinearSync|startLinearSync()]]), which keeps ordering simple and stays far below Linear's rate limits. On boot and after a `LISTEN` reconnect, a [[apps/api/src/linear.ts#async function sweep()|sweep]] frees claims left by a crash (`creating` for more than 2 minutes) and re-syncs tickets from the last 24 hours ([[apps/api/src/linear.ts#const SWEEP_WINDOW|SWEEP_WINDOW]]). The window is deliberate: turning the integration on doesn't import weeks of old tickets.

## 6. Created by a moderator, assigned to them

A ticket without an issue shows **◆ Create Linear issue** in its drawer for moderators. It creates the issue straight away, whatever the priority ([[apps/api/src/linear.ts#export async function createIssueNow|createIssueNow()]], `POST /api/tickets/:id/linear`), with "Created from Sturt's Station by <name>" in the body. If the moderator has connected Linear, the button reads "(assign to me)" and the issue is **assigned to them**. If Linear refuses the assignee (for example they aren't on the team), the issue is still created, unassigned, rather than lost. Automatic urgent/high issues stay unassigned: nobody asked for them.

**Connect Linear** ([[apps/api/src/linear-auth.ts#export function mountLinearAuth|linear-auth.ts]]) is in the Admin drawer once you've signed in with Discord:

```sequence
participants: ui=Dashboard | api=API | lin=Linear
ui -> api: POST /api/auth/linear/start (Bearer session)
note api: state = sealed {discord id, dashboard origin}, 10 min
api --> ui: { url }
ui -> lin: linear.app/oauth/authorize (scope read)
lin --> api: GET /api/auth/linear/callback?code&state
api -> lin: exchange code; query viewer { id name }; revoke the token
note api: moderator_links: discord id → Linear user id + name
api --> ui: 302 to <dashboard>/#linear=connected
```

- **Why a fetch first:** a browser redirect can't carry the dashboard's Bearer session, so the API seals the moderator's Discord id into the OAuth state ([[apps/api/src/auth.ts#export function seal|seal()]]) and reads it back on the callback.
- **Nothing sensitive is kept.** Only the Linear user's id and name are stored; the access token is revoked as soon as the lookup is done. Issues are still created with the workspace API key, so a moderator's Linear permissions don't matter.
- **Linked to Discord, not the admin token.** The admin token has no person behind it, so it can't connect Linear; its issues are unassigned.
- **Off in PR environments,** like Discord sign-in: the callback URL isn't registered for preview domains, and Linear sync is off there anyway.

## Configuration

| Variable | Service | Purpose |
|---|---|---|
| `LINEAR_API_KEY` | api | Personal API key (issues and comments, write) |
| `LINEAR_TEAM_KEY` | api | Team identifier, e.g. `RAI`; resolved to the team id at runtime |
| `LINEAR_WEBHOOK_SECRET` | api | Signing secret of the webhook pointed at `<api>/webhooks/linear`, subscribed to Issues |
| `GUILD_ID` | api | Builds Discord message links in issue bodies |
| `LINEAR_CLIENT_ID`, `LINEAR_CLIENT_SECRET` | api | The OAuth application for Connect Linear (optional; without it, dashboard-created issues are unassigned) |

## Verification

- **e2e** (SR-024–026 in [`e2e/linear.spec.ts`](https://github.com/jacksturt/support-radar/blob/main/e2e/linear.spec.ts)): the issue link renders; a correctly signed "completed" webhook resolves the ticket live and a "started" one reopens it; bad signatures and stale timestamps get 401 and change nothing.
- **Live check** against the real team: one issue created (no duplicate on a second sync), Urgent priority, both labels, a follow-up comment, Resolve → Done. The test issue was deleted afterwards.

## When to change this

- Route by category when more than one team takes tickets; turn off automatic creation if the team wants a person to decide every time (the button already exists); sync title and summary edits when they matter. [More](/docs/decisions#linear)

## Known limits

- **One team.** Every synced ticket goes to `LINEAR_TEAM_KEY`; routing by category to different teams would be a lookup table.
- **Assignment happens once, at creation.** Reassigning in Linear isn't reflected on the dashboard, and automatic issues are never assigned.
- **Edits to the ticket title or summary aren't synced** after creation.
- **No Linear → Discord path.** Closing an issue resolves the ticket but doesn't post in the member's thread; a person still does that.
