---
title: Changelog
summary: What shipped, newest first. One entry per merged pull request, and one per day for the history before pull requests.
order: 2
---

In the spirit of [Railway's changelog](https://railway.com/changelog). Newest first, with two kinds of entry:

- **PR #N: …** is one merged pull request, with a link to it on GitHub and the date it merged. Since PR #1 (2026-12-01), almost every change reaches `main` through a pull request, so each one gets its own entry (the one exception, Connect Linear, was pushed straight to `main` and sits in #0005), in the words of its title and description. A PR that was merged into another PR's branch instead of `main` (PR #15, PR #16) is told in the entry of the PR that brought it to `main`.
- **#000N: …** is one day of commits made straight to `main`, before pull requests. Those changes have no PR to point at, so they're grouped by the day they were built.

Every entry lists its commits at the bottom. Why the split, and when to change it: [Changelog entries](/docs/decisions#changelog-entries).

## PR #20: The journey, in my own words

**2026-12-03** · [Pull request #20](https://github.com/jacksturt/support-radar/pull/20)

A new first page in these docs: [the journey](/docs/journey), the hand-written story of building Sturt's Station, from the first feature list to the last day's polish. It is the only page not written with AI; this PR only added links to it, pointing at the doc sections, code and PRs it talks about. It sorts first and gets a full-width card on the index ([[apps/web/src/docs/DocsApp.tsx#d.order < 0|DocsApp]]). It also carries the README's "Alternatives considered" section, which was pushed to #19's branch just after #19 merged.

_Commits: `f69b137`, `ad9d80e`_

## PR #19: The README points to /docs, and /checklist covers every feature

**2026-12-03** · [Pull request #19](https://github.com/jacksturt/support-radar/pull/19)

The README now opens by sending you to these docs, and is the short version: what Sturt's Station does, how to run the dashboard locally without touching the production bot, the tests, the deploy and the agents. The long Discord setup and the architecture write-up moved behind links to [Getting started](/docs/getting-started) and the [Architecture overview](/docs/overview). SUPPORT-RADAR.md, TESTING.md and the e2e README caught up with the code too.

The [QA checklist](/checklist) now has an item for every user-facing feature. Thirteen new items (SR-104 to SR-116) cover the "new messages" pill, unread dots, the details on a message card, the Audit tab, code chips in these docs, `npm run seed`, the Simulator panel, channel sync, the rules pre-filter, `setup-server`, scenario fallbacks, watch patterns and migrations. Vague or out-of-date steps were rewritten with the exact buttons to press and what you should see. Each item has a **Steps (N)** button (or click its title), **Expand all steps** opens them all, the search box looks inside the steps, and the steps fit a phone screen ([[apps/web/src/checklist/ChecklistApp.tsx#function Row|Row]]). Why it works this way: [The QA checklist](/docs/decisions#the-qa-checklist-one-item-per-feature-steps-one-click-away).

_Commits: `fc0f4a2`, `7902f79`_

## PR #18: Discord and Linear links open the apps

**2026-12-03** · [Pull request #18](https://github.com/jacksturt/support-radar/pull/18)

**Open ticket thread in Discord** never opened Discord. The button only asks the bot to make the thread, and the thread doesn't exist until a moment later, so when it arrived the drawer just showed a plain "✓ Thread open in Discord" label. Now the drawer remembers your click (for that ticket, for 15 seconds) and opens the thread in the Discord app as soon as its link comes back. Every Discord and Linear link in the drawer now opens the app on a computer (`discord://`, `linear://`), with an "in browser" link next to it; on a phone it's a plain link, which the installed app picks up ([[apps/web/src/components/AppLinks.tsx#export function AppLink|AppLink]]). Clicking an existing thread's link also asks the bot to add you to that thread if you aren't in it yet, so a second moderator lands in it too. Why app links: [App links, not websites](/docs/decisions#app-links-not-websites).

_Commits: `3b6442f`, `e0bfe65`, `287cacf`, `8268809`, `46b38d3`, `6036aca`_

## PR #17: Any Discord reply marks a ticket replied

**2026-12-03** · [Pull request #17](https://github.com/jacksturt/support-radar/pull/17)

A reply to a ticket in Discord now marks it "💬 replied" the moment it arrives, with no Claude call: a message in the ticket's thread, or a Reply to one of its messages in the channel, from anyone but the asker or a bot ([[apps/bot/src/answers.ts#export async function markReplies|markReplies()]]). Forwards don't count, and a checked verdict (✅, ❔ or wrong) still wins over "replied". When the bot starts, it applies the same rule to the messages it already has, so tickets answered before the deploy are fixed too.

This re-lands PR #16. That PR was stacked on PR #14 and merged into PR #14's branch seconds after PR #14 reached `main`, so its commits never got there. PR #17 carries the same commits to `main`, plus an index for looking up replies.

- We stopped the start-up sweep bumping a ticket's "updated" time, and it now keeps to the same Discord fetch limits as the thread backfill.
- A failed or over-budget answer check no longer turns "replied" back into "no reply".

_Commits: `2430b81`, `4d86f20`, `89a667b`_

## PR #14: Ticket threads in the drawer

**2026-12-03** · [Pull request #14](https://github.com/jacksturt/support-radar/pull/14)

Moderators can read a ticket's Discord thread in the ticket drawer without opening Discord. A read-only **Thread** section shows it oldest first, re-reads it every 10 seconds and has a Refresh button ([[apps/web/src/components/TicketThread.tsx#export function TicketThread|TicketThread]]). The bot stores thread messages but never analyzes them, so there's no Claude call. When a ticket gets a thread, the bot reads its last 100 messages, and on start-up it re-reads the threads of tickets active in the last two weeks. Threads are for moderators only: anyone else gets a 401, and thread messages stay off the public live stream, the feed, counts and profiles. Why, and when to change it: [Ticket threads in the drawer](/docs/decisions#ticket-threads-in-the-drawer).

This entry also covers PR #15, which was merged into PR #14's branch rather than `main`:

- The **Unanswered** filter now uses the same check as the card's "no reply" tag ([[apps/web/src/components/Panels.tsx#export const showsNoReply|showsNoReply()]]), so the two always agree. Before, a ticket with an open thread dropped out of Unanswered while its card still said "no reply", so in practice only high-priority tickets showed up there.
- A reply in a ticket's thread from anyone other than the asker marks the ticket "💬 answered in thread", live, including 🛠 `/e-ticket` tickets.

_Commits: `4ecc881`, `7a56d31`, `15120b3`, `1426bef`, `b5dd163`, `cf4b7cc`, `58b5b4f`, `708e739`, `c273ad7`, `65d7fde`_

## PR #13: Sort tickets by Newest

**2026-12-03** · [Pull request #13](https://github.com/jacksturt/support-radar/pull/13)

Tickets has a **Sort tickets** dropdown next to Active, Unanswered and Closed: **Priority** (the order until now, and still the default) or **Newest**, most recently opened first ([[apps/web/src/components/ticketSort.ts#export function applyTicketSort|applyTicketSort()]]). One setting covers every filter, it's remembered in this browser, and live updates keep the order. In Newest, a card's time reads "opened … ago" so it matches the order. Why it's per browser: [Ticket sort: one setting in localStorage](/docs/decisions#ticket-sort-one-setting-in-localstorage).

- The filter row now wraps on narrow screens.

_Commits: `27ac89f`, `0262625`_

## PR #11: Unanswered is a filter in Tickets

**2026-12-03** · [Pull request #11](https://github.com/jacksturt/support-radar/pull/11)

The Unanswered tab used its own message-level guess at what nobody had answered, and in production it showed nothing while eight tickets were tagged "no reply". It's gone, along with `GET /api/unanswered` behind it. Tickets now has an **Unanswered** filter between Active and Closed: tickets tagged no reply that no moderator has opened a thread for ([[apps/web/src/components/Panels.tsx#const TICKET_FILTERS|TICKET_FILTERS]]). Wrong answers still show ⚠️ on Active cards. Why it's a filter, and when to change it: [Unanswered is a ticket filter](/docs/decisions#unanswered-is-a-ticket-filter).

_Commits: `1556fff`_

## PR #10: Moderate the scammer from the 🚨 alert

**2026-12-03** · [Pull request #10](https://github.com/jacksturt/support-radar/pull/10)

The 🚨 scam card in the ticket drawer now has the profile's Moderate box right under the scam message, aimed at whoever posted it, with ⏱ Timeout and ⛔ Ban only, no Helper ([[apps/web/src/components/ModPanel.tsx#export function ModPanel|ModPanel]]). A poster with several scam messages gets one box, under their last one. The profile's box is unchanged.

- We stopped Escape closing the ticket drawer while you're typing in a text box.

_Commits: `7135948`, `4dcb9d6`, `5823045`_

## PR #9: Pick an existing organisation

**2026-12-03** · [Pull request #9](https://github.com/jacksturt/support-radar/pull/9)

Setting a member's organisation on their profile now shows the orgs already in use as chips under the box, most used first, filtered as you type. A click fills the box ([[apps/web/src/components/AuthorProfile.tsx#function OrgEditor|OrgEditor]]). Saving "acme rockets" when "Acme Rockets" exists keeps the existing spelling, so one customer doesn't split into two. The list comes from a new public [[apps/api/src/index.ts#app.get("/api/orgs"|GET /api/orgs]].

_Commits: `8e065f2`_

## PR #8: The test suite in three parts

**2026-12-03** · [Pull request #8](https://github.com/jacksturt/support-radar/pull/8)

CI now splits the e2e suite across three runners, each with its own Postgres. The required check is still called `e2e`: it's a small job that passes only if all three shards did, so branch protection and Railway's Wait for CI didn't change. Locally, `npm run test:e2e:fast` ([[scripts/e2e-parallel.ts]]) runs three shards side by side: 73 tests in about two minutes instead of four. `E2E_SHARD=N` gives a run its own ports and database ([[e2e/constants.ts#export const SHARD|SHARD]]), so a second checkout can run the suite at the same time.

_Commits: `9c5125c`_

## PR #7: Every member name opens their profile

**2026-12-03** · [Pull request #7](https://github.com/jacksturt/support-radar/pull/7)

If you can read a member's name, clicking it opens their profile: in the feed (names, avatars and reply previews), on ticket cards, in Audit, and everywhere in the ticket drawer. From a ticket, the profile opens on top of it, so closing it brings you back with your reply draft intact, and Escape closes one panel at a time. Ordinary members get a full profile too: messages, stats, Moderate and Organisation, with "Nothing flagged" instead of an empty risk chart. What stays unlinked, and why: [Member profiles open from anywhere](/docs/decisions#member-profiles-open-from-anywhere).

_Commits: `4cb0324`_

## PR #6: Docs brought up to date

**2026-12-03** · [Pull request #6](https://github.com/jacksturt/support-radar/pull/6)

- We brought the README and SUPPORT-RADAR.md up to date: moderators sign in with Discord (not a shared token), CI gates every deploy, and the deploy notes point at [Operations](/docs/operations) instead of keeping a second, older list of secrets.
- We removed `handoff.md`, a status note from 2026-11-27 that no longer matched anything.
- We added the changelog entries for CI and for building with agents (now PR #2 to PR #5 below).

_Commits: `269a6cd`_

## PR #5: Open thread adds you

**2026-12-03** · [Pull request #5](https://github.com/jacksturt/support-radar/pull/5)

Pressing **Open ticket thread in Discord** on a ticket from #deployments opened a thread, but nobody told the moderator. Threads on a message added nobody, and private `/ticket` threads added only the member, so a thread in a channel you don't follow simply never showed up. Now the moderator who clicked is added in both cases, and an archived thread is reopened first, because Discord won't add anyone to one ([[apps/bot/src/mod-actions.ts#async function addModerator|addModerator()]]). The Audit row ends "; added Mia", or says why it couldn't. Signing in with the admin token adds nobody, because there's no Discord account behind it.

_Commits: `3ceaf7a`_

## PR #4: Building with agents

**2026-12-03** · [Pull request #4](https://github.com/jacksturt/support-radar/pull/4)

The repo now carries its own rules for Claude Code. [[CLAUDE.md]] has the hard rules (never run the bot on the production token, `main` is production) and the definition of done (code, checklist item, spec, docs with "when to change", env sync). Four agents work to them: **test-runner** runs the suites and never edits, **reviewer** checks a diff against the rules, **feature-builder** builds end to end on a branch, and **live-qa** checks production against the live checklist without touching it. `/feature <what>` chains them: build, then test and review in parallel, with up to two rounds of fixes. PR #5 was the first thing built this way: the reviewer caught an archived-thread failure and a docs step nobody could follow before it shipped. A hook ([[.claude/hooks/guard.mjs]]) blocks starting the bot locally and pushing to `main`, from Bash or PowerShell; 42 test cases keep it honest.

_Commits: `08986a8`_

## PR #3: Required checks on main

**2026-12-02** · [Pull request #3](https://github.com/jacksturt/support-radar/pull/3)

Since the repo went public, `typecheck` and `e2e` are required checks on `main`: a red pull request can't be merged (admins can bypass in an emergency; Railway's Wait for CI still gates the deploy). With Railway's Wait for CI from PR #2, that's two gates, one in front of the merge and one in front of production. Why both, and when to change them: [CI and merge gates](/docs/decisions#ci-and-merge-gates). This was the first PR merged under the new protection.

- We gave the docs sidebar's section links a little more room.

_Commits: `9ff92a0`, `6619b68`_

## PR #2: Nothing ships red

**2026-12-02** · [Pull request #2](https://github.com/jacksturt/support-radar/pull/2)

Until now the test suite ran on a laptop, when someone remembered. [[.github/workflows/ci.yml|ci.yml]] runs typecheck and all 66 end-to-end tests on GitHub Actions for every pull request and every push to `main`, about five minutes a run. Postgres runs as a service container on the same port and credentials as `npm run db`, so the tests have no CI-only code paths. A failed run uploads the Playwright report and traces. On its very first run it caught a real bug: one spec passed locally only because a real Discord server id was in the local `.env`, which CI doesn't have.

Every service now has **Wait for CI** on ([[.railway/railway.ts#checkSuites|checkSuites]]). A push to `main` sits at "Waiting" until its checks pass and is skipped if they fail, so production keeps the last good version.

- We moved the GitHub actions to their current major versions (Node 24).

_Commits: `65ce7d5`, `b9b2af1`, `48d30c1`, `fc7dbcd`_

## PR #1: Bans follow Discord

**2026-12-01** · [Pull request #1](https://github.com/jacksturt/support-radar/pull/1)

"⛔ Banned" used to stay forever, even after someone was unbanned in Discord. Now unban someone there (or they rejoin) and it clears, with an Audit entry by Discord ([[apps/bot/src/bans.ts#export async function recordUnban|recordUnban()]]). When the bot starts, it re-checks everyone shown as banned against Discord's ban list, which catches unbans made while it was offline. A banned member rejoining sends a notification under Bad actors.

- We hid **Sign in with Discord** in PR environments, where Discord doesn't know their address; previews use the admin token.

_Commits: `ff59c9d`, `537526c`_

## #0005: Helpers, repeat issues, edit history, and notifications

**2026-12-01**

Until today Sturt's Station mostly watched for things going wrong. Today it learned to notice things going right: the members whose answers are reliably correct, and the fixes that made a whole category of questions go away. Let's get into it! 🚉

### Helpers

Every community answer already gets checked. Now those verdicts add up. The new **Helpers** tab ranks members by a helpfulness score (✅ +1, ◐ +½, ⚠️ −1, halving every 14 days), and anyone over the threshold with at least three correct answers is marked **⭐ Suggested Helper**. A moderator can grant them a Helper role in Discord with one click; the bot creates the role the first time ([[apps/bot/src/mod-actions.ts#async function grantRole|grantRole()]]). It's a suggestion, never automatic. Profiles now open for anyone, not just bad actors, and show every checked answer with its verdict.

### Trends: is the same problem coming back?

Incident detection catches three reports in ten minutes. **Trends** watches weeks. Each category gets its ticket count for the last 30 days against its own threshold, eight weekly bars, the words that keep coming up ("postgres ×10"), and example tickets. Over the threshold, it's marked **🔁 Repeat issue: needs a permanent fix**. ([[apps/api/src/hydrate.ts#export async function trends|trends()]])

### IOPS, measured

Railway's post talks about increasing "the IOPS between human interactions" but doesn't say how to measure it. Trends now opens with four numbers that do: median time to the first human reply, the share answered within an hour (red under 50%, amber under 80%), community answers per day (and how many were wrong), and tickets resolved per day ([[apps/api/src/hydrate.ts#export async function iops|iops()]]).

### Every version of a message

Posting a scam and editing it into "gm everyone" once it's been seen no longer works. Each edit saves the text it replaces, with the verdict that version had. Moderators click "(edited)" or "message deleted" to see every version, flagged ones in red ([[apps/web/src/components/MessageHistory.tsx#export function MessageHistory|MessageHistory]]). Editing or deleting a message after it was flagged adds a little risk, once per message.

### Notifications

Click 🔕 in the header to get browser notifications for possible incidents, urgent tickets, scams aimed at someone, engineer requests, wrong answers and bad actors (someone new marked, or back over the flag threshold, no ticket needed), and switch off the ones you don't want. They work while the dashboard is open, even in a background tab. Click one to jump straight to the ticket ([[apps/web/src/notify.ts#export function useNotifications|useNotifications()]]).

### Ban, timeout lengths, and a message to the member

Bad actors now has a **Ban** button next to Timeout. It asks "Confirm ban?" first, because a ban doesn't wear off. Every profile has a **Moderate** box: pick ⏱ Timeout, ⛔ Ban or ⭐ Helper, choose how long a timeout lasts (1 minute to 1 week), optionally write the member a message, and Send ([[apps/web/src/components/ModPanel.tsx#export function ModPanel|ModPanel]]). The bot DMs the message to them and saves it as the reason in Discord's audit log. When Discord refuses with its usual bare "Missing Permissions", the Audit tab now says why, for example `"Helper" is above the bot's highest role`.

### Docs before a human, /ticket, and organisations

Ask a question and the bot now answers first with what might already solve it: matching Railway docs pages and earlier community answers that were checked correct ([[apps/bot/src/self-serve.ts#export async function findHelp|findHelp()]]). Two buttons follow. **✅ That solved it** closes the ticket, and nobody had to step in. **🙋 I still need help** raises its priority and marks it "needs a human" on the dashboard, with a notification if you want one.

Three Discord commands, each with one job. **/engineer** is for talking to a person: a short form, then a private thread with you where the engineer role is mentioned so engineers join. No ticket, and no separate staff thread any more. **/ticket** is for filing a request: a form (category, urgency, summary, details), and it goes straight onto the dashboard. Only you see the confirmation, along with any docs that might solve it. **/e-ticket**, run inside an /engineer thread, has Claude write a ticket from the conversation and what you said before it, marked 🛠. Run it again later and it updates the same ticket.

**Sign in with Discord.** Moderators now sign in with their Discord account instead of pasting a shared token. If you can moderate the server in Discord (owner, Administrator, Manage Server or Timeout Members), you can moderate here. The Audit tab says who did what, "by Mia". The admin token still works for scripts and previews.

**Create a Linear issue from any ticket, assigned to you.** Open a ticket and click **◆ Create Linear issue**: it works at any priority, not just urgent and high. Connect your Linear account once from the Admin panel and the issue is assigned to you.

**Pull requests get their own copy of Sturt's Station.** Every PR opens a Railway PR environment with its own database, API and dashboard, loaded with the demo data, so a change can be clicked through before it ships. The bot stays offline in previews, so they never touch the real Discord server or Linear.

Members can be tagged with their **organisation** from their profile. Tickets show "🏢 Acme Rockets", and opening one lists that organisation's other open tickets, so two people reporting the same outage for one customer are seen together.

### Fixes and improvements

- We renamed the demo data to the real persona bots: powder-a-poweruser, Founder Fred, scallywag-a-scammer and friends, instead of made-up names.
- We fixed a dashboard more than 2,000 events behind silently missing the rest. The API now sends a `resync` and the dashboard reloads its snapshot ([[apps/web/src/store.ts#const resync = async|resync()]]).
- We stopped re-analyzing a message when Discord sends an "edit" that doesn't change the text, like a link preview loading. That was an LLM call each time.
- We moved every risk change into one function ([[apps/bot/src/risk.ts#export async function addRisk|addRisk()]]), so the score, its history and the live update can't drift apart.
- We widened the triage panel on large screens so all six tabs fit.
- The demo seed now has eight weeks of history.

_Commits: `1ce1237`, `a45e310`, `b2f6521`, `f033e79`, `99260fe`, `5c48283`_

## #0004: Bad actor profiles, a stream that always comes back, Sturt's Station

**2026-11-30**

Support Radar has a new name: **Sturt's Station**. Today was about trust: trusting that the dashboard is live, that a button press did something, and that a "bad actor" label comes with evidence. Let's get into it! 🚉

### Bad actor profiles

Click anyone in **Bad actors** and a profile slides in. At the top: their risk right now, how many messages were flagged, how many they've sent, and a Timeout button. Below that is a **risk over time** chart. It jumps at every flagged message and decays between them on the same 24-hour half-life the analyzer uses, with a dashed line at the flag threshold. Hover for the score at any moment; click a dot to jump to the message behind it.

Then the evidence: **flagged messages first**, each showing how much risk it added and the AI's reason, followed by everything they've said across every channel, and any moderator actions taken against them. If they get flagged again while you're looking, the profile updates in place.

Risk used to be a single number per person. It's now backed by a [[packages/shared/src/schema.ts#export const riskEvents|risk_events]] ledger written in the same transaction as the score, and drawn by [[apps/web/src/components/AuthorProfile.tsx#function RiskChart|RiskChart]]. The migration rebuilt history for everyone from past analyses.

### See the scam, not just the 🚨

A ticket marked 🚨 SCAM now shows the scam message itself under the banner: who posted it, when, and why it was flagged. Click the poster's name to open their profile. The badge and the list come from one shared SQL condition ([[apps/api/src/hydrate.ts#function scamAimedAt|scamAimedAt]]), so they can't disagree.

### A live stream that always comes back

Chrome's `EventSource` quietly gives up for good when a reconnect gets an error response, like a 502 while the API redeploys. Every open dashboard would sit on a grey dot until someone reloaded. The dashboard now runs its own reconnect loop ([[apps/web/src/store.ts#function connect()|connect()]]): it backs off from 1 s to 15 s, retries the moment the browser comes back online, and treats 45 s without a keep-alive ping as a dead connection. It always resumes from the last event it saw, so nothing is missed or repeated.

### Buttons that tell you what happened

**Timeout 10m** now reads "Timing out…" while the bot works, then becomes a "⏱ Timed out · 9m left" countdown. If Discord refuses, the button shows the reason with a Retry ([[apps/web/src/components/Panels.tsx#export function TimeoutControl|TimeoutControl]]). Before, the button never changed, and the result only appeared in the Audit tab.

### Decisions, and when to change them

A new docs page covers every major choice: why it was made, what it costs, the **measurable signal** that means it should change, what to move to, and how big that move is. When SSE should become WebSockets (not for scale), when Redis earns a place behind the outbox (keep the outbox, add a relay), when the analyzer needs its own service. Every system page now ends with a "When to change this" section.

### Fixes and improvements

- We fixed `/#triage` doing nothing when the dashboard was already open; switching panes on a phone now updates the URL too.
- We fixed the demo seed using an out-of-date spam weight, so the demo's spammer is now flagged like the real analyzer would flag them.
- We changed the Linear label on new issues to `sturts-station`.
- We added a `FUTURE.md` entry for edit and delete history on messages.

_Commits: `4cf1741`, `257338b`_

## #0003: Talk to an Engineer, Linear sync, a dashboard for your phone, docs in the app

**2026-11-28**

The biggest day yet. The dashboard went mobile, members got a way to ask for a human, urgent tickets started showing up in Linear, and the whole system got documentation you can click straight into the code. Let's get into it! 🚉

### Talk to an Engineer

`/engineer` in Discord opens a form for a category, an urgency and project details. Submitting it opens a **private thread** with the member, posts the request and their recent tickets to a staff-only `#talk-to-engineer` channel, and puts it on the dashboard as a 🛠 ticket ([[apps/bot/src/engineer.ts#export async function handleEngineerModal|handleEngineerModal]]). When it's urgent or high, it goes to Linear too.

### Linear, synced both ways

Urgent and high tickets become Linear issues automatically, with the conversation, priority and labels attached. Follow-ups are added as comments. Resolve the ticket in the dashboard or close the issue in Linear, and the other side follows. Exactly-once creation across API replicas uses conditional updates in Postgres ([[apps/api/src/linear.ts#export function startLinearSync|startLinearSync]]), and a signed webhook keeps the two from echoing each other forever.

### Built for your phone

On a phone the dashboard shows one pane at a time with a bottom Feed/Triage bar. Channels live in a Discord-style drawer you open with ☰ or a swipe from the left edge. The layout leaves room for the notch and the home bar.

### Engineering docs, in the app

`/docs` has reference pages with sequence diagrams and code references that resolve when the site is built. Every reference opens the exact line, on GitHub in production or in VS Code locally. A **Getting started** page lists every environment variable and where to get it, and a searchable **glossary** maps about 100 "how does X work?" questions to code. If a referenced function moves, the build warns and the tests fail.

### Tests, and a checklist for everything else

A Playwright suite runs the real API, Postgres and browser on desktop and phone sizes. Whatever it can't automate is in an interactive QA checklist at `/dev/checklist`, and a test keeps the two in sync.

### A queue that knows what matters

Priority comes first, so an urgent outage is never buried. A ticket where someone posted a scam aimed at the asker counts as at least high. Within a priority: scams, then engineer requests, then possibly wrong answers, then recency.

### Fixes and improvements

- We fixed live updates going missing on reconnect when two writes committed in the opposite order to their ids. Replay now overlaps the last 100 events, and a test proves the overlap is needed.
- We fixed the scam flag marking tickets for scams posted hours outside their conversation.
- We renamed `/api/bootstrap` to `/api/snapshot`.
- We fixed the Discord invite links: the main bot was missing permissions `/engineer` needs, and the persona link granted Manage Channels.
- We matched the persona names to the real bots (Founder Fred, scallywag-a-scammer, and friends).
- We rewrote the eval docs to say what's actually being judged, not just the scores.
- We started `FUTURE.md`, a log of what we'd build with more time.

_Commits: `7091add`, `4cec385`, `3601833`, `7b938f6`, `a4671cd`, `3c60da5`, `76733aa`, `7982cab`, `34e6438`, `610360b`, `aa6da40`, `cac468a`, `350ff16`, `e060f52`, `569ace2`, `5d65f56`, `7cbca69`, `8d06a02`, `8d40273`, `738acd8`, `6ce05b8`_

## #0002: Every question gets a ticket, community answers get checked

**2026-11-25**

The first full run of the persona bots against the real pipeline taught us a lot, mostly about what Claude will and won't pretend to be. Let's get into it! 🚉

### Every question gets a ticket

Until the bot can point people to existing docs, a question without a ticket could go unanswered unnoticed. So every question now gets one, with how-tos at low priority. The queue stays a safety net, not a filter.

### Community answers, checked

When someone answers a question, by replying, mentioning the asker or answering right after, the answer is linked to that question's ticket and graded by Claude Sonnet: correct, partial, incorrect or unsure. A confidently wrong answer moves the ticket up its priority level, appears at the top of Unanswered, and adds a gentle correction to reply assist's talking points. The eval gained answer pairs, and every wrong answer must be caught.

### Fixes and improvements

- We fixed the scammer persona posting Claude's refusal into #help. Claude (rightly) won't write phishing lures, so the scammer is fully scripted, and any refusal-shaped reply from any persona falls back to its scripted line.
- We fixed the same for the deliberately wrong answer, which Claude kept correcting instead of getting wrong.
- We fixed Discord join messages being stored as empty messages.
- We improved incident detection: deploy, build and networking tickets now count together, because one outage gets described three ways.
- We raised the spam weight from 8 to 12, so a three-message flood flags the author.
- We fixed the outage scenario's feature fan turning her outage report into a feature request.

_Commits: `d219724`, `fd51ea4`, `354d597`, `0651c5c`_

## #0001: Support Radar ships

**2026-11-24**

Day one. A Discord bot that streams a support community into a live dashboard, with Claude triaging every message, deployed on Railway the same evening. Let's get into it! 🚉

### A live feed in about a second

Every message in the watched channels reaches the browser in about a second, through a Postgres outbox, `LISTEN/NOTIFY` ([[packages/shared/src/events.ts#export function listen|listen()]]) and Server-Sent Events ([[apps/api/src/stream.ts#export async function subscribe|subscribe()]]). Edits and deletes update in place, replies show what they're replying to, and a reconnecting browser replays exactly what it missed. When the bot restarts it backfills recent history, so a deploy doesn't leave a hole.

### AI triage that never blocks the feed

A regex pre-filter catches floods and known scam patterns for free; Claude Haiku handles the rest. Each message gets an intent, a sentiment and eight bad-actor labels, and people who need help get a suggested ticket. Analysis arrives a moment after the message, so if Claude is slow, rate-limited, over budget or down, the feed doesn't wait.

### Bad actors, risk and incidents

Each person has a risk score that halves every 24 hours. One confident scam flags someone immediately; a spammer cools off overnight; a single rude remark never flags anyone. When three people report the same kind of problem within ten minutes, a possible-incident banner appears.

### Reply assist, not auto-reply

Talking points for the support engineer, and a "freshen up" pass on *their own* draft. There's no send button: a person writes the reply, so a person owns it.

### A simulated Railway community

Seven persona bots act out an outage, a normal day and a raid, so the tool has realistic traffic to work on.

### Fixes and improvements

- We moved the Railway config to Infrastructure as Code, ahead of `railway.json` config-as-code being retired.
- We made the bot back off its own login retries after a crash loop used up Discord's daily login limit.
- We tuned the classifier prompt with an eval: label F1 went from 83% to 95%.
- We made security reports always get a ticket, and stopped labeling scam victims as scammers.

_Commits: `32d5805`, `db87c78`, `cd506f6`, `d98e1c0`, `aa2838b`, `e1f1ed7`_
