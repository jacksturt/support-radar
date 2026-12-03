# E2E tests (Playwright)

Real browser, driving the real dashboard against the real API against a real Postgres. Nothing in that chain is mocked. Discord and Claude are the two things left out, on purpose: tests write message rows and outbox events straight into Postgres, which is exactly what the bot does, so the `pg_notify` → `LISTEN` → SSE → browser path under test is the production one. What only a live Discord server, Claude, Linear or Railway can prove lives in the QA checklist as **live** items.

The **QA checklist** at `/dev/checklist` (data: [`apps/web/src/checklist/checklist-data.ts`](../apps/web/src/checklist/checklist-data.ts)) is the source these specs are pulled from. Every check there has a stable `SR-` id; a spec covering it starts its title with that id (`test("SR-014 resolving a ticket moves it to Closed", …)`), and the checklist marks it `e2e: covered` or `partial` with the spec file in `e2eNote`. [`checklist.spec.ts`](checklist.spec.ts) fails if the two ever disagree.

## One-time setup

Nothing beyond the normal repo setup (`npm install`, a `.env`). The suite drives your locally installed **Chrome** (`channel: "chrome"`), so there's no Playwright browser download. CI uses the Google Chrome already installed on GitHub's Ubuntu runners: see [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) and [Operations → CI](/docs/operations#ci).

## Running the suite

```bash
npm run db           # embedded Postgres on :5433; leave it running
npm run test:e2e:fast # the whole suite in 3 parallel shards (~2 min); -- --shards=4 to change
npm run test:e2e     # headless, one process (~4 min)
npm run test:e2e:ui  # Playwright UI mode, best for writing and debugging specs
npx playwright test -g SR-014        # one check by id
npx playwright test e2e/docs.spec.ts # one file
```

Playwright starts its own API (port **8788**) and web dev server (port **5174**); in `test:e2e:fast`, shard N uses 8788+N×10 and 5174+N×10, and tears them down afterwards, so a running `npm run dev` (8787 / 5173) doesn't interfere.

On failure, a trace and screenshot land in `e2e/.output/`; open the trace with `npx playwright show-trace <path>`.

## How the suite is isolated

| Concern | How |
|---|---|
| Database | Its own `radar_e2e` database on the embedded Postgres. [`prepare.ts`](prepare.ts) creates and migrates it before the API starts. Your dev `radar` database is never touched. |
| Test data | Every test starts from a fresh database: the `seeded` auto-fixture in [`helpers.ts`](helpers.ts) calls [`reset()`](db.ts), which truncates every table with `restart identity`, runs the demo seed, and adds one confidently wrong community answer. |
| Claude | `DAILY_LLM_BUDGET_USD=0` on the test API. Nothing in the specs calls Claude, and if something regressed into doing so, the budget guard would refuse. |
| Linear | `LINEAR_API_KEY=""` on the test API, so issue creation is off; `LINEAR_WEBHOOK_SECRET` is a test value so the webhook path can be exercised with real signatures. |
| Discord | Not involved. [`postMessage()`](db.ts) inserts a message, its analysis and the outbox events, like the bot's ingest and analyzer would. |
| Parallelism | Inside one run: `workers: 1`, `fullyParallel: false`, because specs share one database and reset it. Across runs: shards. `E2E_SHARD=N` gives a run its own ports and its own `radar_e2e_N` database ([`constants.ts`](constants.ts)), so `npm run test:e2e:fast` runs 3 shards side by side ([`scripts/e2e-parallel.ts`](../scripts/e2e-parallel.ts)) and CI runs 3 on separate runners. Shards split by spec file, so they're uneven; a very long spec file slows its shard. |

After `reset()`, ticket ids are fixed because identities restart: **#1** Connecting app to Postgres (low, has the wrong answer), **#2** Duplicate Pro plan charge (medium), **#3** Production 502s after deploy (urgent), **#4** 502 errors after deploy (high), **#5** Healthchecks failing in us-west (high). There's an active deploy incident over #3–#5, and "scallywag-a-scammer" (the scammer) is the only flagged author. Specs may rely on this; if you change the seed, update the comment on `reset()` and this paragraph.

## Projects

| Project | Device | Runs |
|---|---|---|
| `desktop` | Desktop Chrome | every spec except `mobile.spec.ts` |
| `mobile` | iPhone 13 viewport, touch, Chrome engine | `mobile.spec.ts` (phone layout, docs on a phone) |

## Files

| File | Covers |
|---|---|
| `feed.spec.ts` | SR-001–006, SR-031, SR-070, SR-104–105: load, live dot, channels, analysis on cards, ticket drawer, channel switch, live streaming, reconnect and resync, the "new messages" pill, unread dots |
| `triage.spec.ts` | SR-007–011, SR-098, SR-100: ticket order, Closed filter, bad actors, Unanswered filter (every "no reply" card in Active, any priority or thread), incident banner, Newest sort |
| `admin.spec.ts` | SR-012–018: token, resolve, dismiss, incident resolve, thread and timeout queued + audited |
| `mobile.spec.ts` | SR-019–023, SR-029, SR-064, SR-093, SR-100: phone layout, drawer, deep link, full-width ticket, docs fit, checklist steps fit, profile from a feed avatar, ticket sort fits |
| `profile.spec.ts` | SR-093: anyone's profile from a feed avatar or name, a ticket card's name, names in the ticket drawer (stacked over it) and Audit; an org on an ordinary member |
| `linear.spec.ts` | SR-024–026: issue link, signed webhook resolves and reopens live, bad signature and replay rejected |
| `docs.spec.ts` | SR-027–028, SR-067, SR-097, SR-103: every `/docs` page renders with all code refs resolved; navigation; the glossary filter; the changelog (one entry per PR, earlier days by day) and unique heading anchors; the journey is the first doc and its links land |
| `engineer.spec.ts` | SR-066: a /engineer request becomes a 🛠 ticket (calls the bot's real `upsertEngineerTicket()`), merges into an open ticket, leads its priority |
| `auth.spec.ts` | SR-084: who counts as a moderator, signed sessions, sign-in from the URL fragment, a refused sign-in |
| `bans.spec.ts` | SR-088: an unban or rejoin in Discord clears ⛔ Banned (calls the bot's real handlers) |
| `history.spec.ts` | SR-071: edit and delete history with each version's verdict; risk for editing after a flag |
| `insights.spec.ts` | SR-072–074: Helpers, Trends, human contact (IOPS) |
| `linear-auth.spec.ts` | SR-090: Connect Linear, the sealed OAuth state, Create Linear issue where Linear is off |
| `moderate.spec.ts` | SR-018, SR-076–077, SR-094: Ban, the profile's Moderate box, the 🚨 alert's Moderate box, timeout countdown |
| `notify.spec.ts` | SR-075: browser notifications (with a stand-in for the Notification API) |
| `preview.spec.ts` | SR-086: Discord and Linear stay off in PR environments unless `LIVE_INTEGRATIONS` overrides |
| `selfserve.spec.ts` | SR-079–081: docs offered first, "still need help" and "that solved it", /ticket requests, organisations |
| `thread.spec.ts` | SR-095: a ticket's Discord thread in the drawer's Thread section (calls the bot's real `backfillThread()`, `ingestMessage()` and `ticketThreadParent()` with stand-in Discord objects), moderators only (401 signed out, not on the public stream), Refresh and the 10 s poll, app links, not in the feed, not analyzed; SR-098: a Discord reply from anyone but the asker, in the thread or to the ticket's message in the channel, answers the ticket (live, and the boot sweep) |
| `app-links.spec.ts` | SR-101: Discord and Linear links in the drawer are `discord://-/…` and `linear://…` with an "in browser" link to the website next to each; https and no "in browser" on an iPhone; "Open ticket thread in Discord" asks to open `discord://…` once the (simulated) bot sets the thread, read off a DevTools session (`Page.frameRequestedNavigation`), because the browser hands custom schemes to the OS; clicking an existing thread's links sends the join request, and the bot's real `runModAction()` with a stand-in thread adds a moderator who isn't in it and deletes the request (no Audit row) for one who is. "in browser" links are found by their accessible name, "<main link text> in browser" |
| `checklist.spec.ts` | Checklist ↔ spec agreement; SR-064: the checklist page itself (steps open and close, expand all, search inside steps, marks, filters) |
| `db.ts`, `prepare.ts`, `helpers.ts`, `constants.ts` | Database helpers, the reset, fixtures, shared constants |

## Adding a spec

1. Find (or add) the item in `checklist-data.ts`, with steps a newcomer could follow.
2. Write the spec with the item's id at the start of its title.
3. Set the item's `e2e` to `covered` (or `partial`, saying what's missing in `e2eNote`) and put the spec file name in `e2eNote`.
4. Run `npx playwright test e2e/checklist.spec.ts`: it fails until steps 2 and 3 agree.

Prefer role and label locators (`getByRole("button", { name: "Resolve" })`) over CSS. The app has no `data-testid`s, except `data-item` on checklist rows and `data-coderef` / `data-unresolved` on docs chips, where there's nothing semantic to grab.

## Gotcha: "Close" also matches "Closed"

`getByRole("button", { name: "Close" })` is a substring match, and the Tickets tab has a "Closed" filter button. Playwright's strict mode then fails the click with "resolved to 2 elements". Every close-the-drawer click uses `{ name: "Close", exact: true }`. The same applies to any short label that's a prefix of another (`Active`, `Admin`), and the Tickets filters (`Active`, `Unanswered`, `Closed`) are clicked with `exact: true`.

## Gotcha: message text also appears in reply previews

When someone replies to a message, the reply's card shows "↪ newton-a-newcomer hi all! how do i connect…" above it. A plain `getByText("how do i connect my node app")` in the feed therefore matches the original *and* every reply preview. Feed assertions anchor to the start of the original (`getByText(/^hi all! how do i connect my node app/)`). Inside the ticket drawer, where there are no previews but each message card also contains its relative time, the plain substring is right and the anchored regex is wrong.

## Gotcha: the closed phone drawer is still in the DOM

The mobile channel drawer slides off-screen with a transform; it isn't unmounted, so it's still "visible" by CSS. It's marked `aria-hidden` when closed, which takes it out of role queries. `mobile.spec.ts` targets `nav[aria-hidden=false]` for the open drawer and asserts `nav[aria-hidden=true]` to prove it closed. On desktop the drawer is `md:hidden`, so the channel buttons aren't duplicated.

## Gotcha: web servers start before `globalSetup`

Playwright launches `webServer` entries before running `globalSetup`, so preparing the database in `globalSetup` would let the API boot against a missing or unmigrated `radar_e2e`. The API's web-server command is `npx tsx e2e/prepare.ts && npm run start -w @radar/api` instead. Scripts you run against `radar_e2e` by hand need `DATABASE_URL=…/radar_e2e npm run migrate` first, or inserts fail with "column … does not exist" after a schema change.

## Gotcha: shell env beats `.env`, even when empty

Every service loads the repo `.env` with `process.loadEnvFile`, which never overwrites a variable that's already set, and an empty string counts as set. That's how the test API turns Linear off (`LINEAR_API_KEY: ""` in `playwright.config.ts`) while your `.env` still holds a real key. Don't "fix" an empty override by deleting it: the real key would come back and the suite would create real Linear issues from seeded urgent tickets.

The other direction matters too: anything a spec relies on must be set in `playwright.config.ts`, not just your `.env`, because CI has no `.env`. CI caught this once: Discord thread links need `GUILD_ID`, and the engineer spec passed locally only because the real id was in `.env`. The config now sets a fake one.

## Gotcha: docs references are resolved at build time

`docs.spec.ts` fails when a `[[path#needle]]` reference in `apps/web/content/docs/` no longer matches the code. Usually that means a function was renamed: update the needle. Two parser traps showed up while writing the docs: a needle can't contain `[`, `]` or `|` (they end the reference, so `messageBlock(ids: number[])` breaks), and a run of three backticks anywhere in prose (even inside inline code) starts a "fenced block", so every reference after it on the page silently stays unresolved.

## Gotcha: screenshots of a live dashboard need a real wait

Chrome's one-shot `--screenshot` flag captures at page load, before the snapshot fetch and SSE stream have delivered anything, so it shows "Loading #…" and empty panels even against a healthy deployment. For manual screenshots, use Playwright (or CDP) and wait for the live dot (`getByTitle("Live: streaming from Discord")`) or a few seconds. `--virtual-time-budget` never finishes at all, because the SSE connection never goes idle.

## Not automated, on purpose

- **Discord, Claude, Linear issue creation, Railway**: the live items in the checklist (SR-030, SR-033–035, SR-040–047, SR-050–052, SR-060–063). Running the bot locally against the production token would race the deployed bot for every message and slash command; use a separate test bot if you automate these.
- **SSE reconnect replay (SR-031)**: needs the API killed mid-test; the logic is small and lives in `subscribe()` in `apps/api/src/stream.ts`.
- **Header stats (SR-032)**: depend on wall-clock windows.
- **Swipe gestures and safe areas (SR-036)**: need a real phone.

## No `/dev/test-coverage` page

COORDINATOR's coverage page cross-references `data-testid`s against specs. This app deliberately selects by role and label instead of test ids, so the equivalent here is `checklist.spec.ts`: coverage is tracked per checklist item, and the test proves the tracking is true.
