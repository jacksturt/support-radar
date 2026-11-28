# Testing checklist

Every behavior worth checking before a demo or deploy has an ID. **Auto** items are covered by a Playwright spec in [`e2e/`](e2e) (the test name starts with the ID). **Manual** items need real Discord, Claude or Railway, so a person runs them. **Eval** items are covered by `npm run eval`.

## Running the automated suite

```bash
npm run db          # embedded Postgres on :5433, leave it running
npm run test:e2e    # headless, about 1.5 minutes
npm run test:e2e:ui # Playwright UI mode, for writing and debugging specs
```

- **What it covers:** a real browser drives the real web app against the real API and a real Postgres.
- **Its own database:** the suite uses `radar_e2e`, created, migrated and reseeded automatically. Your dev `radar` database is never touched.
- **Its own ports:** the API runs on 8788 and the web app on 5174, so a running `npm run dev` doesn't get in the way.
- **What it leaves out:** Discord and Claude. Tests write messages and outbox events straight to Postgres, exactly as the bot does, so the `pg_notify` → LISTEN → SSE → browser path is exercised for real. `DAILY_LLM_BUDGET_USD=0` guarantees no Claude spend.
- **Fresh data for every test:** each test starts from a freshly seeded database (see `reset()` in [`e2e/db.ts`](e2e/db.ts) for exactly what's in it).
- **Browser:** the suite uses the locally installed Chrome (`channel: "chrome"`), so there's no browser download. In CI, run `npx playwright install chrome` first.
- **Two projects:** `desktop` (Desktop Chrome) runs every spec except `mobile.spec.ts`, which runs in the `mobile` project (iPhone 13 viewport with touch).

## Dashboard: feed

| ID | Check | How |
|---|---|---|
| SR-001 | Dashboard loads and the live dot turns green (SSE connected) | Auto |
| SR-002 | Channels are grouped under their Discord categories; #help is selected by default | Auto |
| SR-003 | Message cards show intent, bad-actor labels (e.g. "Scammer") and a 🎫 ticket link | Auto |
| SR-004 | The ticket link opens the ticket: summary, source messages, checked community answers with explanation | Auto |
| SR-005 | Switching channels swaps the feed | Auto |
| SR-006 | A new message appears live without reloading | Auto |
| SR-030 | Edits and deletes in Discord update the card in place ("deleted" shown) | Manual |
| SR-031 | After the API restarts, the browser reconnects and replays missed events (Last-Event-ID), with no duplicates | Manual |

## Dashboard: triage

| ID | Check | How |
|---|---|---|
| SR-007 | Tickets: wrong-answer tickets first, then urgent → low | Auto |
| SR-008 | Active/Closed filter | Auto |
| SR-009 | Bad actors are ranked by risk; FLAGGED above the threshold; actions disabled without a token | Auto |
| SR-010 | Unanswered: wrong-answer section, then people waiting, oldest first | Auto |
| SR-011 | Incident banner after 3 people report deploy problems | Auto |
| SR-032 | Header stats (msgs/min, mood, open tickets, flagged, AI spend) match reality | Manual |

## Moderator actions (ADMIN_TOKEN)

| ID | Check | How |
|---|---|---|
| SR-012 | Wrong token is rejected | Auto |
| SR-013 | Right token unlocks actions and is remembered after a reload | Auto |
| SR-014 | Resolve moves a ticket to Closed | Auto |
| SR-015 | Dismiss suggestion | Auto |
| SR-016 | Mark resolved clears the incident banner | Auto |
| SR-017 | Open ticket thread is queued and shows in the Audit tab | Auto (queue) |
| SR-018 | Timeout 10m is queued and shows in the Audit tab | Auto (queue) |
| SR-033 | With the bot running, SR-017 actually opens a Discord thread on the original message, tags the user, and the audit row turns **done** | Manual |
| SR-034 | With the bot running, SR-018 actually times the member out in Discord | Manual |
| SR-035 | Reply assist: talking points include a gentle correction when a community answer was wrong; "freshen up" rewrites *your* draft; there is no send button | Manual (spends ~$0.01) |

## Mobile

| ID | Check | How |
|---|---|---|
| SR-019 | No sideways overflow; bottom Feed/Triage bar; Admin button on screen | Auto |
| SR-020 | Bottom bar switches between feed and triage | Auto |
| SR-021 | ☰ opens the channel drawer from the left; picking a channel closes it | Auto |
| SR-022 | `/#triage` deep-links to the triage pane | Auto |
| SR-023 | Tickets open full-width | Auto |
| SR-036 | On a real phone: swipe right from the left edge opens the drawer, swipe left closes it; notch and home-bar spacing look right | Manual |

## Linear

| ID | Check | How |
|---|---|---|
| SR-024 | Tickets with a Linear issue show `◆ RAI-n` in the list and a link in the ticket | Auto |
| SR-025 | A signed webhook moving the issue to Done resolves the ticket live; moving it back reopens it | Auto |
| SR-026 | Webhooks with a bad signature or a timestamp older than 5 minutes are rejected (401) | Auto |
| SR-047 | A new urgent or high ticket creates exactly one Linear issue (priority, `support-radar` + category labels, Discord messages with links); a merged follow-up adds a comment; Resolve/Dismiss in the dashboard moves it to Done/Canceled; Done/Canceled in Linear resolves/dismisses the ticket | Manual (real Linear) |

The e2e API runs with `LINEAR_API_KEY` empty, so the suite never creates real issues.

## Engineering docs (/docs)

| ID | Check | How |
|---|---|---|
| SR-027 | Every docs page renders; all `[[path#needle]]` code references resolve; no literal `[[` in prose; no diagram errors or page errors | Auto |
| SR-028 | The dashboard's 📖 link opens the docs, docs navigate client-side, and "← Dashboard" goes back | Auto |
| SR-029 | Docs pages don't overflow sideways on a phone | Auto |

## Discord bot and pipeline

| ID | Check | How |
|---|---|---|
| SR-040 | A message posted in a watched channel appears on the dashboard within a few seconds, then gets its analysis | Manual |
| SR-041 | Bot restart backfills messages sent while it was down | Manual |
| SR-042 | A follow-up from the same person on the same topic merges into their existing ticket | Manual |
| SR-043 | An answer to a question is linked to its ticket and graded (✅ / ◐ / ⚠️ / ❔) | Manual |
| SR-044 | `/engineer`: the form opens; on submit, the member gets a private thread and #talk-to-engineer gets a thread with category, urgency, project, recent tickets and a link back | Manual |
| SR-045 | #talk-to-engineer never appears in the dashboard feed | Manual |
| SR-046 | Classifier quality: label F1, intent, tickets, wrong answers caught and correct answers passed all meet thresholds | Eval (`npm run eval`, ~$0.03) |

## Simulator

| ID | Check | How |
|---|---|---|
| SR-050 | **Outage** scenario: personas report a deploy outage and the incident banner fires | Manual |
| SR-051 | **Raid** scenario: scammer, spammer and troll get labeled and flagged | Manual |
| SR-052 | **Normal day** scenario: questions get tickets; the scripted wrong answer gets ⚠️ | Manual |

## Deploy (Railway)

| ID | Check | How |
|---|---|---|
| SR-060 | `npx railway config plan` shows no unexpected drift | Manual |
| SR-061 | All 5 services report SUCCESS; `/healthz` returns `ok` | Manual |
| SR-062 | The live dashboard loads on a phone over mobile data (not just Wi-Fi) | Manual |
| SR-063 | The daily LLM budget guard stops spending at `DAILY_LLM_BUDGET_USD` | Manual |
