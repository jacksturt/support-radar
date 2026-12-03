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
| `version` | – | bumped on message and ticket events; the Helpers and Trends tabs refetch on change |
| `epoch` | – | bumped by every snapshot load; a resync clears the feeds and the open channel reloads |

Components derive what they need with `useMemo` in [[apps/web/src/App.tsx#export function App|App]]: active ticket counts, flagged authors, active incidents, unread dots (message count per channel versus the last count seen).

## 2. Desktop layout

| Region | Component | Notes |
|---|---|---|
| Header | [[apps/web/src/App.tsx#function StatsStrip|StatsStrip]] | msgs/min, mood over 1 hour, open tickets, flagged, AI spend vs budget; live dot (green when SSE is open) |
| Incident banner | [[apps/web/src/App.tsx#function IncidentBanner|IncidentBanner]] | One row per active incident; "Mark resolved" (admin) |
| Channels | `channelList()` in App | Grouped by Discord category; purple dot for unread |
| Feed | [[apps/web/src/components/Feed.tsx#export function Feed|Feed]] | Sentiment bar, reply context, intent tag, label chips with confidence, ticket link; auto-scroll that pauses when you scroll up. The avatar ("Open <name>'s profile"), the name and the name in a reply preview open that member's profile |
| Triage | Ticket order: priority first (a scam aimed at the asker counts as at least high, never above urgent); within a priority 🚨 scam, then 🛠 engineer requested, then wrong answer, then recency. [[apps/web/src/components/Panels.tsx#export function TicketList|TicketList]], [[apps/web/src/components/Panels.tsx#export function BadActors|BadActors]], [[apps/web/src/components/Panels.tsx#export function AuditLog|AuditLog]] | Tabs with counts. Tickets has three filters ([[apps/web/src/components/Panels.tsx#const TICKET_FILTERS|TICKET_FILTERS]]): **Active**, **Unanswered** (every Active ticket tagged "no reply", any priority, thread or not, same order; the tag and the filter share [[apps/web/src/components/Panels.tsx#export const showsNoReply|showsNoReply]]; empty: "Every active ticket has a reply.") and **Closed**. A wrong community answer shows on its card as "⚠️ possibly wrong answer" with an amber background and sorts up within its priority. The asker's name on a ticket card (top right) and the member in Audit open their profile; the rest of a card opens the ticket |
| Ticket sort | [[apps/web/src/components/ticketSort.ts#export function useTicketSort|useTicketSort]], [[apps/web/src/components/ticketSort.ts#export function applyTicketSort|applyTicketSort]] | A "Sort tickets" dropdown at the right of the filter row: **Priority** (the triage order above, the default) or **Newest** (most recently opened first, by the ticket's `createdAt`; tickets opened at the same moment keep priority order). In Newest the card's time reads "opened … ago" so it matches the order; in Priority it's the last activity (`updatedAt`). One setting for all three filters, remembered in this browser (`localStorage` key `radar.ticketSort`). The order is computed on every render from the store, so tickets arriving or changing over the stream land in the chosen order. See [Decisions](/docs/decisions#ticket-sort-one-setting-in-localstorage) |
| Ticket drawer | [[apps/web/src/components/Panels.tsx#export function TicketDrawer|TicketDrawer]] | Summary, actions, source messages, checked answers, Linear link, reply assist; the asker's name ("From …"), the name on every message, each answerer's name and a scam poster's name open their profile on top of the ticket (closing it, with × or Escape, returns to the ticket and any reply draft; Escape closes only the top panel); a 🚨 ticket's red banner shows each scam message, and under it a Moderate box aimed at its poster (⏱ Timeout or ⛔ Ban with a length and message, no ⭐ Helper; once per poster, under their last scam message; admin); "📚 The bot offered" (the docs and earlier answers sent, and the asker's response); "🏢 org" with that organisation's other open tickets; for a ticket with a Discord thread, a read-only **Thread** section ([[apps/web/src/components/TicketThread.tsx#export function TicketThread|TicketThread]]), **signed-in moderators only** (signed out it says "Sign in to read the thread"): the thread's messages oldest first, names opening profiles, re-read every 10 seconds while open and on "Refresh", with "Open in Discord ↗" for the Discord app and "in browser" for discord.com. Every Discord and Linear link in the drawer ("✓ Thread open in Discord ↗", "Open in Discord ↗", "Open the conversation ↗", "💬 Answered before …", "See the bot's reply in Discord ↗", "◆ RAI-n in Linear ↗") opens the **app**, with a small "in browser" link to the website next to it ([[apps/web/src/components/AppLinks.tsx#export function AppLink|AppLink]]: [[apps/web/src/components/AppLinks.tsx#export function discordAppUrl|discordAppUrl()]] turns `https://discord.com/channels/…` into `discord://-/channels/…`, [[apps/web/src/components/AppLinks.tsx#export function linearAppUrl|linearAppUrl()]] turns `https://linear.app/…` into `linear://…`), because moderators work in the desktop apps and a website tab means signing in again. On a phone the links stay https, which the installed app picks up, and there's no "in browser" ([App links](/docs/decisions#app-links-not-websites)). "Open ticket thread in Discord" only queues the request (the bot makes the thread and adds the moderator a moment later), so the drawer remembers the click and, when the ticket comes back with its thread, opens it in the Discord app itself ([[apps/web/src/components/AppLinks.tsx#export function openInApp|openInApp()]]); only for that ticket and within 15 seconds; the button turns into "✓ Thread open in Discord ↗" either way. Signed in, clicking a link to an existing thread also asks the bot, in the background, to add you to it if you aren't in it yet; Audit shows "Join thread for ticket #N" only when it did. Until someone writes in the thread, the section says "No messages in the thread yet". It loads with the moderator's token from `GET /api/messages?channel=<thread id>`, which refuses everyone else; the public stream never carries thread messages, which is why it polls. It keeps its own state, not the store's feeds, so the feed never shows it ([Discord bot → Ticket threads](/docs/discord-bot#ticket-threads)). Escape closes it, except while typing in a text box (a reply draft or a message to the member) |
| Ticket row tags | [[apps/web/src/components/Panels.tsx#export function OrgTag|OrgTag]], `SelfServeTag` | "🏢 Acme Rockets"; "📚 docs sent", "✅ self-served", "🙋 needs a human" (sorted up within its priority, after 🛠 ENGINEER) |
| Organisation | [[apps/web/src/components/AuthorProfile.tsx#function OrgEditor|OrgEditor]] | On every profile: "🏢 Organisation" with Set / Change (admin). While editing, "Existing:" chips below the box list orgs already in use (most members first, filtered case-insensitively by what's typed, from [[apps/api/src/index.ts#app.get("/api/orgs"|GET /api/orgs]]); clicking one fills the box in its existing spelling. A new name still works, and saving a name that matches an existing org apart from case stores the existing spelling ([[apps/api/src/index.ts#app.post("/api/authors/:id/org"|route]]), so "acme rockets" never becomes a second org. Saving updates their open tickets live |
| Moderate box | [[apps/web/src/components/ModPanel.tsx#export function ModPanel|ModPanel]] | On every profile (admin), and under each scam message in a 🚨 ticket's banner with only ⏱ Timeout and ⛔ Ban (its `kinds` prop). Pick one of ⏱ Timeout, ⛔ Ban or ⭐ Helper; for a timeout pick a length (1m to 1 week); optionally write the member a message; then Send. Ban asks to confirm. Shows "⏱ Timed out · N left", "⛔ Banned" or "⭐ Helper", and the last failure with Discord's reason. Bad actors rows keep a quick "Timeout 10m" and "Ban" |
| Helpers | [[apps/web/src/components/Insights.tsx#export function Helpers|Helpers]] | Members whose checked answers add up to a positive score, best first; "⭐ SUGGESTED HELPER" over the threshold; "⭐ Grant Helper role" (admin) queues a `grant_role` action and reflects the bot's result. Data from `GET /api/authors/helpers` |
| Trends | [[apps/web/src/components/Insights.tsx#export function Trends|Trends]] | One card per category: tickets in 30 days vs its threshold, "🔁 Repeat issue", 8 weekly bars (hover for the count), words that keep coming up, and example tickets. Data from `GET /api/trends` |
| Human contact (IOPS) | [[apps/web/src/components/Insights.tsx#function IopsCard|IopsCard]] | Top of Trends: first human reply, answered within 1h (red under 50%, amber under 80%, green otherwise), answers / day (and share wrong), resolved / day, over 7 days. Hover a number for how it's counted. Data from `GET /api/iops`. [What the numbers mean](/docs/decisions#iops-what-human-interactions-means-here) |
| Notifications | `NotifyMenu` in App, [[apps/web/src/notify.ts#export function useNotifications|useNotifications]] | 🔕/🔔 in the header. Turn on browser notifications and pick kinds; saved in this browser. "Bad actors" fires when someone new is marked or someone's risk goes back over the flag threshold (their previous risk decayed to now, so cooling off and offending again counts). "Docs didn't help" fires when an asker presses "I still need help". Fires on transitions in the store (never on page load); clicking one focuses the tab and opens the ticket or profile |
| Message history | [[apps/web/src/components/MessageHistory.tsx#export function MessageHistory|MessageHistory]] | "(edited)" and "message deleted" in the feed, profiles and tickets open every version with its labels and reason. Moderators only; others are asked to unlock |
| Member profile | [[apps/web/src/components/AuthorProfile.tsx#export function AuthorProfile|AuthorProfile]] | Anyone's profile, not only bad actors. Any member name on the dashboard opens it ([[apps/web/src/components/ui.tsx#export function ProfileName|ProfileName]]): Bad actors, Helpers, a feed message's avatar or name ([[apps/web/src/components/Feed.tsx#function MessageCard|MessageCard]]) or reply preview, a ticket card, Audit, any name in the ticket drawer (stacked over the ticket, see [Decisions](/docs/decisions#member-profiles-open-from-anywhere)), or a notification. The feed avatar is out of the tab order; the name is the keyboard stop. For a member with no risk the chart is replaced by "Nothing flagged, so no risk has been recorded." and the empty flagged section is hidden, so what's left is their organisation, the Moderate box and their messages. Risk now, message counts, labels, the Moderate box; a risk-over-time chart (jumps at each flagged message, decays between, dashed flag line, hover readout, click a dot to find the message); flagged messages first with "+N risk" and the reason, then all messages across channels; moderator actions. Data from `GET /api/authors/:id/profile`; refetches when the author changes on the stream. For anyone with checked answers (helpers, say) it adds a helpfulness stat and every checked answer with its verdict |

## 3. Phone layout

Below Tailwind's `md` breakpoint, stacking three columns squeezed the triage panel into a sliver. The phone layout instead shows **one pane at a time**:

- **Bottom bar** with Feed and Triage. Triage shows the active ticket count and a red dot when anyone is flagged or a community answer looks wrong. `#triage` in the URL opens straight onto triage ([[apps/web/src/App.tsx#location.hash === "#triage"|initial pane]]).
- **Channel drawer** from the left, like Discord: ☰ beside the channel name (with an unread dot), or a swipe right from the left 32 px of the feed; swipe left or tap the backdrop to close; picking a channel closes it. The closed drawer is `aria-hidden`, so it's out of the accessibility tree and the tests' role queries.
- **Compact stats row** that scrolls sideways under the header.
- **Safe areas.** `viewport-fit=cover` with `env(safe-area-inset-*)` padding on the header, drawer and bottom bar for notches and home indicators; `h-dvh` so mobile browser chrome doesn't cut off the bottom bar.
- **Drawers** (ticket, admin) are full-width on small screens.

The e2e `mobile` project (iPhone 13 viewport with touch) checks for sideways overflow, the pane switch, the drawer, the deep link and full-width tickets.

## 4. Moderator auth

Anyone with the URL can watch. Acting requires signing in as a moderator, from the Admin drawer.

```sequence
participants: ui=Dashboard | api=API | dc=Discord
ui -> api: GET /api/auth/discord?return=<dashboard origin>
note api: return must be in CORS_ORIGINS; state + return in a signed, HttpOnly cookie (10 min)
api --> ui: 302 to discord.com/oauth2/authorize (scopes identify guilds)
ui -> dc: moderator approves
dc --> api: GET /api/auth/discord/callback?code&state
api -> dc: exchange code; GET /users/@me and /users/@me/guilds
note api: moderator = owner, or Administrator / Manage Server / Timeout Members in GUILD_ID
api --> ui: 302 to <dashboard>/#session=<signed token, 12 h>
note ui: stored in localStorage, fragment removed; sent as Authorization: Bearer
```

- **Who counts** ([[apps/api/src/auth.ts#export function canModerate|canModerate()]]): whoever can already moderate in Discord: the server owner, or roles with Administrator, Manage Server or Timeout Members. No separate list to keep in sync, and removing someone's Discord role removes their dashboard access at their next sign-in.
- **The session** ([[apps/api/src/auth.ts#export function issueSession|issueSession()]]) is a token signed with `SESSION_SECRET` (HMAC-SHA256) carrying the moderator's Discord id, name and avatar, valid 12 hours. There's no session table: the API verifies the signature on each request ([[apps/api/src/auth.ts#export const requireModerator|requireModerator]]). Rotating `SESSION_SECRET` signs everyone out.
- **Why the URL fragment:** the API and dashboard are on different domains, and browsers increasingly block cookies across sites. A fragment is never sent to a server or written to access logs, and the dashboard removes it immediately ([[apps/web/src/api.ts#export function takeSignInFromUrl|takeSignInFromUrl()]]).
- **Connect Linear** (once signed in with Discord) links your Linear account, so issues you create from a ticket are assigned to you. See [Linear sync](/docs/linear#6-created-by-a-moderator-assigned-to-them).
- **The audit log names the moderator.** Every action stores `requested_by` (the Discord id) and their name, shown as "by …" in the Audit tab.
- **`ADMIN_TOKEN` still works** under "Use the admin token instead": for scripts, the e2e tests, and environments where Discord sign-in isn't set up. In PR environments the Discord button is hidden even though the credentials are copied: Discord only redirects to registered URLs, and a preview's generated domain isn't one ([[apps/api/src/auth.ts#export function discordLoginConfigured|discordLoginConfigured()]]). Actions taken with it are logged as "by Admin token".

Without signing in, buttons render disabled with a tooltip instead of disappearing, so watchers can see what moderators can do.

## 5. These docs

The docs you are reading are built by a Vite plugin, [[apps/web/docs-plugin.ts#export function docsPlugin|docsPlugin()]], which exposes `virtual:docs`:

1. Read `apps/web/content/docs/*.md` and their frontmatter (title, summary, order).
2. Replace each `[[path#needle|label]]` outside fenced code with a `coderef:N` link, resolving the needle to the **first line containing it** in the repo ([[apps/web/docs-plugin.ts#function buildDocs|buildDocs()]]). Unresolved refs keep `line = null` and log a build warning.
3. Record the commit being built (`RAILWAY_GIT_COMMIT_SHA`, else `git rev-parse HEAD`) so GitHub links open the exact line at that commit.
4. List each page's `##` and `###` headings for "On this page", with an id from the heading text. A repeated heading gets `-1`, `-2` like GitHub ([[apps/web/docs-plugin.ts#export function uniqueSlug|uniqueSlug()]]), so every daily changelog entry can have its own "Fixes and improvements" (how the changelog is organised: [Changelog entries](/docs/decisions#changelog-entries)). [[apps/web/src/docs/DocMarkdown.tsx#function rehypeHeadingIds|rehypeHeadingIds()]] gives the rendered headings the same ids, in the same order, so the links land.

The [journey](/docs/journey) is the one page that isn't engineering reference: it's the author's own account of building this, kept in their words. It has `order: -1`, so it sorts first, and the index gives any page with a negative order a full-width card ([[apps/web/src/docs/DocsApp.tsx#d.order < 0|DocsApp]]). **Change when:** a second non-reference page needs the top slot, or readers in the interview skip past it to the architecture more than they read it; then move it behind a "Start here" link on the overview instead.

In dev the plugin watches the docs and every referenced file and reloads the page on change. [[apps/web/src/docs/DocsApp.tsx#export function DocsApp|DocsApp]] is a small pushState router; [[apps/web/src/docs/CodeRef.tsx#export function CodeRef|CodeRef]] renders chips (GitHub on the live site; VS Code, Cursor or GitHub in dev); [[apps/web/src/docs/SequenceDiagram.tsx#export function SequenceDiagram|SequenceDiagram]] draws fenced code blocks tagged `sequence` as SVG. [[apps/web/src/main.tsx#const DocsApp = lazy|main.tsx]] loads the docs bundle only on `/docs`, so the dashboard doesn't carry markdown or syntax highlighting.

## When to change this

- **Notifications:** Web Push when people need alerts with the dashboard closed. [More](/docs/decisions#notifications-in-the-browser-not-push-yet)
- **Moderator auth:** server-side sessions (revocable one at a time) if a 12-hour window after a demotion is too long. [More](/docs/decisions#moderator-auth)
- **Transport:** WebSocket only for two-way features; see [Live streaming](/docs/streaming#when-to-change-this). [More](/docs/decisions#sse-to-the-browser)

## Known limits

- **Sessions can't be revoked one at a time.** A demoted moderator keeps access until their 12-hour session ends; rotating `SESSION_SECRET` signs everyone out.
- **The admin token is still a shared secret.** Keep it for scripts and previews; actions with it aren't tied to a person.
- **Feeds are capped** in memory per channel; older history isn't paginated in the UI yet.
- **Swipe gestures** are covered by manual check SR-036, not automated.
