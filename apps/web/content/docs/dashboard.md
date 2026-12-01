---
title: Dashboard
summary: The React dashboard — snapshot plus stream state, the Discord-like desktop layout, the one-pane phone layout with a left channel drawer, moderator auth, and how these docs are built.
order: 60
---

## Design summary

`apps/web` is a static React 19 + Vite + Tailwind 4 app with **no router and no data library**. One reducer ([[apps/web/src/store.ts#function reducer(s: State, a: Action)|reducer]]) holds everything; it's filled by a snapshot and kept current by the SSE stream (see [Live streaming](/docs/streaming)). The layout mirrors Discord because the people using it live in Discord: channels on the left, the feed in the middle, triage on the right. On a phone it becomes one pane at a time, with a bottom tab bar and a Discord-style channel drawer. `/docs` is a separate, lazily loaded bundle.

## 1. State

| Slice | Filled by | Updated by |
|---|---|---|
| `channels` | `/api/snapshot` | `channels` events |
| `feeds[channelId]` | `/api/messages?channel=` on first open | `message` events (upsert by id, sorted by time, capped) |
| `tickets`, `authors`, `incidents`, `modActions`, `sim` | snapshot + parallel fetches | the matching events |
| `stats` | snapshot | polled every 10 s |
| `fresh` | – | ids of newly arrived messages, for the flash-in animation |
| `version` | – | bumped on message and ticket events; the Unanswered tab refetches on change |

Components derive what they need with `useMemo` in [[apps/web/src/App.tsx#export function App|App]]: active ticket counts, flagged authors, active incidents, unread dots (message count per channel versus the last count seen).

## 2. Desktop layout

| Region | Component | Notes |
|---|---|---|
| Header | [[apps/web/src/App.tsx#function StatsStrip|StatsStrip]] | msgs/min, mood over 1 hour, open tickets, flagged, AI spend vs budget; live dot (green when SSE is open) |
| Incident banner | [[apps/web/src/App.tsx#function IncidentBanner|IncidentBanner]] | One row per active incident; "Mark resolved" (admin) |
| Channels | `channelList()` in App | Grouped by Discord category; purple dot for unread |
| Feed | [[apps/web/src/components/Feed.tsx#export function Feed|Feed]] | Sentiment bar, reply context, intent tag, label chips with confidence, ticket link; auto-scroll that pauses when you scroll up |
| Triage | Ticket order: priority first (a scam aimed at the asker counts as at least high, never above urgent); within a priority 🚨 scam, then 🛠 engineer requested, then wrong answer, then recency. [[apps/web/src/components/Panels.tsx#export function TicketList|TicketList]], [[apps/web/src/components/Panels.tsx#export function BadActors|BadActors]], [[apps/web/src/components/Panels.tsx#export function Unanswered|Unanswered]], [[apps/web/src/components/Panels.tsx#export function AuditLog|AuditLog]] | Tabs with counts |
| Ticket drawer | [[apps/web/src/components/Panels.tsx#export function TicketDrawer|TicketDrawer]] | Summary, actions, source messages, checked answers, Linear link, reply assist |
| Bad actor profile | [[apps/web/src/components/AuthorProfile.tsx#export function AuthorProfile|AuthorProfile]] | Opened by clicking a name in Bad actors. Risk now, message counts, labels, Timeout; a risk-over-time chart (jumps at each flagged message, decays between, dashed flag line, hover readout, click a dot to find the message); flagged messages first with "+N risk" and the reason, then all messages across channels; moderator actions. Data from `GET /api/authors/:id/profile`; refetches when the author changes on the stream |

## 3. Phone layout

Below Tailwind's `md` breakpoint, stacking three columns squeezed the triage panel into a sliver. The phone layout instead shows **one pane at a time**:

- **Bottom bar** with Feed and Triage. Triage shows the active ticket count and a red dot when anyone is flagged or a community answer looks wrong. `#triage` in the URL opens straight onto triage ([[apps/web/src/App.tsx#location.hash === "#triage"|initial pane]]).
- **Channel drawer** from the left, like Discord: ☰ beside the channel name (with an unread dot), or a swipe right from the left 32 px of the feed; swipe left or tap the backdrop to close; picking a channel closes it. The closed drawer is `aria-hidden`, so it's out of the accessibility tree and the tests' role queries.
- **Compact stats row** that scrolls sideways under the header.
- **Safe areas.** `viewport-fit=cover` with `env(safe-area-inset-*)` padding on the header, drawer and bottom bar for notches and home indicators; `h-dvh` so mobile browser chrome doesn't cut off the bottom bar.
- **Drawers** (ticket, admin) are full-width on small screens.

The e2e `mobile` project (iPhone 13 viewport with touch) checks for sideways overflow, the pane switch, the drawer, the deep link and full-width tickets.

## 4. Moderator auth

Anyone with the URL can watch. Acting requires `ADMIN_TOKEN`, entered in the Admin drawer, checked against `POST /api/admin/check`, and kept in `localStorage` ([[apps/web/src/api.ts#export function setToken|setToken]]). Admin requests send it as a bearer token ([[apps/web/src/api.ts#export async function api|api()]]). Without it, buttons render disabled with a tooltip instead of disappearing, so watchers can see what moderators can do.

## 5. These docs

The docs you are reading are built by a Vite plugin, [[apps/web/docs-plugin.ts#export function docsPlugin|docsPlugin()]], which exposes `virtual:docs`:

1. Read `apps/web/content/docs/*.md` and their frontmatter (title, summary, order).
2. Replace each `[[path#needle|label]]` outside fenced code with a `coderef:N` link, resolving the needle to the **first line containing it** in the repo ([[apps/web/docs-plugin.ts#function buildDocs|buildDocs()]]). Unresolved refs keep `line = null` and log a build warning.
3. Record the commit being built (`RAILWAY_GIT_COMMIT_SHA`, else `git rev-parse HEAD`) so GitHub links open the exact line at that commit.

In dev the plugin watches the docs and every referenced file and reloads the page on change. [[apps/web/src/docs/DocsApp.tsx#export function DocsApp|DocsApp]] is a small pushState router; [[apps/web/src/docs/CodeRef.tsx#export function CodeRef|CodeRef]] renders chips (GitHub on the live site; VS Code, Cursor or GitHub in dev); [[apps/web/src/docs/SequenceDiagram.tsx#export function SequenceDiagram|SequenceDiagram]] draws fenced code blocks tagged `sequence` as SVG. [[apps/web/src/main.tsx#const DocsApp = lazy|main.tsx]] loads the docs bundle only on `/docs`, so the dashboard doesn't carry markdown or syntax highlighting.

## When to change this

- **Moderator auth:** Discord login with role checks as soon as there's a second moderator or any real use. [More](/docs/decisions#moderator-auth)
- **Transport:** WebSocket only for two-way features; see [Live streaming](/docs/streaming#when-to-change-this). [More](/docs/decisions#sse-to-the-browser)

## Known limits

- **One shared admin token.** No per-moderator identity in the audit log; real use needs Discord OAuth and role checks.
- **Feeds are capped** in memory per channel; older history isn't paginated in the UI yet.
- **Swipe gestures** are covered by manual check SR-036, not automated.
