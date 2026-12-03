// The living QA checklist: manual things to click and verify, grouped by
// area. Whoever ships a feature adds its items here in the same commit; a
// checklist that never grows is worse than none. Items that turn out to be
// reliably automatable are exactly the ones that should graduate into e2e/
// next (see e2e/README.md): this list is where specs get pulled from, not a
// replacement for them.
//
// `id` must stay stable once shipped. It's the localStorage key a run's
// pass/fail/weird marks are stored under, and the prefix of the Playwright
// test that covers it ("SR-014 resolving a ticket…"), so renaming one
// silently clears it for everyone and breaks the coverage link.
//
// `steps` are written for someone who has never used the app: exact button
// text, tab names and URLs as they exist in the code today, not "go do the
// thing". Labels drift as the UI changes; if a step reads wrong, fix it in the
// same commit that changed the label.
//
// `phase` splits the two QA passes. "dashboard" is everything verifiable with
// just the web app, API and Postgres (seeded or demo data is fine). "live"
// needs a real outside system: the Discord bot or server, Claude, Linear or
// Railway. It's what's being verified that decides the phase, not what's
// needed to set up the data.
//
// `e2e` is tracked for dashboard items only: "covered" (a spec exercises
// this behavior), "partial" (a spec touches it but not everything the item
// describes; `e2eNote` says what's missing) or "none". Update it in the same
// commit that adds or removes coverage. e2e/checklist.spec.ts fails if a spec
// title's SR id isn't marked covered/partial here, or if an item marked
// covered/partial has no spec.

export type Phase = "dashboard" | "live";

export interface ChecklistItem {
  id: string;
  label: string;
  phase: Phase;
  detail?: string;
  /** Step by step, for someone who has never used the app. */
  steps?: string[];
  /** Hand-maintained e2e coverage, dashboard items only. */
  e2e?: "covered" | "partial" | "none";
  /** Spec file(s) this maps to, or what's missing for "partial"/"none". */
  e2eNote?: string;
}

export interface ChecklistSection {
  key: string;
  title: string;
  items: ChecklistItem[];
}

const OPEN = "Open the dashboard: https://web-production-53dfcafc.up.railway.app (or http://localhost:5173 locally, after `npm run dev -w @radar/api` and `npm run dev -w @radar/web`).";
const UNLOCK = 'Sign in as a moderator: click "🔑 Admin" (top right), then "Sign in with Discord" (or, where that is not set up, open "Use the admin token instead", paste the ADMIN_TOKEN and click "Save"). Confirm "Signed in as …" appears, then close the drawer with ×.';
const SEED = "Locally, `npm run seed` fills the dashboard with demo data (an outage, a scam, a troll, a spammer, a billing problem) if you have no Discord traffic.";

export const CHECKLIST: ChecklistSection[] = [
  {
    key: "feed",
    title: "Feed",
    items: [
      {
        id: "SR-001",
        label: "Dashboard loads and the live stream connects",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/feed.spec.ts",
        steps: [OPEN, "Next to \"Sturt's Station\" in the header, confirm the small dot turns green within a few seconds (hover it: \"Live: streaming from Discord\")."],
      },
      {
        id: "SR-002",
        label: "Channels are grouped under their Discord categories, and #help is selected by default",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/feed.spec.ts",
        steps: [OPEN, 'In the left column, confirm channels sit under headings like "🛟 SUPPORT" and "💬 COMMUNITY".', 'Confirm the feed header (above the messages) says "# help".'],
      },
      {
        id: "SR-003",
        label: "Message cards show intent, bad-actor labels and a ticket link",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/feed.spec.ts",
        steps: [
          OPEN,
          SEED,
          'Under a question, confirm a small uppercase intent tag ("QUESTION") and a purple "🎫 ticket #N" link.',
          'Under a scam or insult, confirm a red label chip (e.g. "Scammer 95%").',
          "Confirm each card has a thin coloured bar on its left edge (sentiment: green positive, red negative).",
        ],
      },
      {
        id: "SR-004",
        label: "The ticket link opens the ticket with its summary, messages and checked answers",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/feed.spec.ts",
        steps: [
          'Click a "🎫 ticket #N" link under any message.',
          'Confirm a panel slides in from the right with "Ticket #N", a priority badge, the title, a one-paragraph summary, and a "From <name>" section with the original message(s).',
          'If someone answered, confirm the "Community answers" section shows the answer with a verdict chip (✅ / ◐ / ⚠️ / ❔) and a one-line explanation.',
          "Close it with × (top right of the panel).",
        ],
      },
      {
        id: "SR-005",
        label: "Switching channels swaps the feed",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/feed.spec.ts",
        steps: ['Click "# general" in the left column.', "Confirm the feed header changes and the messages are different from #help."],
      },
      {
        id: "SR-006",
        label: "A new message appears live without reloading",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/feed.spec.ts (writes the message row + outbox event directly, like the bot)",
        steps: [
          OPEN,
          "In Discord, post a message in #help (or have someone else post one). Without Discord, `npx playwright test -g SR-006` plays the bot's part.",
          'Without reloading, confirm it appears at the bottom of the feed within ~2 seconds with a brief purple flash, shows "analyzing…", then gains its intent tag.',
        ],
      },
      {
        id: "SR-030",
        label: "Edits and deletes in Discord update the card in place",
        phase: "live",
        steps: ["Post a message in #help and wait for it to appear on the dashboard.", "Edit it in Discord. Confirm the card's text changes in place (no duplicate card) and it's re-analyzed.", 'Delete it in Discord. Confirm the card shows as "deleted" rather than vanishing.'],
      },
      {
        id: "SR-031",
        label: "After a disconnect the browser catches up with no gaps or duplicates",
        phase: "dashboard",
        e2e: "partial",
        e2eNote: "e2e/feed.spec.ts covers the API side (two transactions committing out of id order, then a Last-Event-ID reconnect) and the browser side (the stream drops, reconnects get 502s, the dashboard keeps retrying and catches up). A real network drop is still manual.",
        steps: [
          OPEN,
          "Disconnect for ~30 seconds and confirm the green dot goes grey. Easiest: DevTools → Network → Offline, then open chrome://net-internals/#sockets in another tab and click \"Flush socket pools\". Offline on its own doesn't close a stream that's already open. Airplane mode or turning off Wi-Fi also works, but the dot may take up to 45 seconds to notice.",
          "While disconnected, have someone post 2–3 messages in Discord.",
          "Reconnect (Network back to No throttling). Within a few seconds confirm the dot turns green again and the missed messages appear once each, in order, without reloading.",
          "Open the same channel in a fresh tab and confirm both feeds match.",
        ],
      },
      {
        id: "SR-070",
        label: "A tab too far behind to replay reloads its snapshot instead of silently missing events",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/feed.spec.ts (the e2e API runs with REPLAY_MAX=300; covers both the API's resync frame and the browser catching up)",
        steps: [
          "Locally, start the API with REPLAY_MAX=300 (any number above 100 works).",
          "Open the dashboard, then block the stream: DevTools → Network → right-click the /api/stream request → Block request URL, and reload so the dot stays grey.",
          "Generate 400+ outbox events (e.g. run the Raid scenario twice, or in psql: insert into events (type, ref_id) select 'noop', g::text from generate_series(1, 400) g), then post one real message.",
          "Unblock the URL. Within a few seconds confirm the dot turns green, the feed reloads, and the message posted while blocked appears once.",
        ],
      },
      {
        id: "SR-071",
        label: "\"(edited)\" and \"message deleted\" open every version of the message, with each version's verdict (moderators only)",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/history.spec.ts (edits and deletes go through the bot's real ingestEdit/ingestDelete; Discord itself is SR-044-style manual)",
        steps: [
          'Open #general. sparticus-a-spammer\'s "gm everyone ☀️" shows "(edited)". Click it without the Admin token and confirm the dialog asks you to unlock.',
          'Unlock Admin, click "(edited)" again, and confirm Version 1 is the fake Nitro link with a "Scammer" chip and its reason, and "Current" is "gm everyone ☀️", with a note that a flagged version was edited away.',
          "Live: post a message in Discord that gets flagged, edit it, and confirm the dashboard shows \"(edited)\" and the history has both versions. Then delete it and confirm \"message deleted\" opens the final text.",
          'Open that person\'s profile and confirm "Edited after flag" and "Deleted after flag" chips on the message, and that their risk went up by 8 for each (once per message, however many edits).',
        ],
      },
      {
        id: "SR-104",
        label: "Scrolled up to read? The feed stays put and offers \"N new messages ↓\" instead of jumping to the bottom",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/feed.spec.ts (messages written like the bot's ingest)",
        steps: [
          OPEN,
          "In #help, scroll the feed up a screen or more, so the newest message is out of view.",
          'Have a message arrive in #help (post one in Discord, or run "▶ Normal day" from the Admin drawer). Confirm the feed does not move, and a purple "1 new message ↓" pill appears at the bottom of the feed (the number counts up with each new one).',
          'Click the pill: the feed jumps to the newest message and the pill disappears. From now on new messages scroll into view on their own again.',
          "Scroll up, then scroll back to the bottom yourself: the pill disappears too.",
        ],
      },
      {
        id: "SR-105",
        label: "A channel you've opened shows a purple unread dot when new messages arrive while you're elsewhere",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/feed.spec.ts",
        detail: "Only channels opened since the page loaded get a dot: the dashboard compares each channel's message count with the count when you last looked.",
        steps: [
          OPEN,
          'Click "# general" in the left column, then click "# help" to go back.',
          'Have a message arrive in #general (post one in Discord, or run "▶ Raid" from the Admin drawer, whose spammer posts there). Confirm a small purple dot appears at the right of "# general" (hover it: "New messages").',
          'Click "# general": the dot disappears and the new message is in the feed.',
          'On a phone, confirm the "☰" button beside the channel name also shows a dot while any channel has unread messages.',
        ],
      },
      {
        id: "SR-106",
        label: "Message card details: reply preview, BOT tag, ⚑ flagged, \"⚡ rules\" marker, and hover text for the sentiment, the AI's reason and the exact time",
        phase: "dashboard",
        e2e: "none",
        e2eNote: "SR-003 covers the intent tag, labels and ticket link; these smaller details aren't asserted.",
        steps: [
          OPEN,
          SEED,
          'In #help, find a reply: confirm a "↪ <name> <first words of the message it replies to>" line above it.',
          'Confirm messages from persona bots show a small "BOT" tag after the name (in the seeded demo every member is a persona bot; a human\'s messages have no tag), and scallywag-a-scammer\'s name is red with "⚑ flagged" after it (hover: "Risk score N").',
          'Hover the coloured bar on a card\'s left edge: "sentiment 0.42" (or similar). Hover the intent and label chips: the AI\'s one-line reason ("seeded demo data" for seeded messages). Hover the time ("3m ago"): the full date and time.',
          'Open #general and find sparticus-a-spammer\'s copy-pasted spam: confirm "⚡ rules + AI" next to its labels (a flood the rules settle on their own shows "⚡ rules", with no AI call); hover it for "Deterministic pre-filter signals (rate, duplicates, scam patterns)".',
          'A message whose analysis gave up after retries shows "analysis failed" instead of tags (rare; seen live when Claude is down).',
        ],
      },
    ],
  },
  {
    key: "triage",
    title: "Triage panel",
    items: [
      {
        id: "SR-007",
        label: "Tickets list: urgent first; a scam aimed at the asker counts as high; a wrong answer leads only within its priority",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/triage.spec.ts",
        steps: [OPEN, SEED, 'In the right column, make sure the "Tickets" tab and "Active" filter are selected.', 'Confirm URGENT tickets are at the top, then HIGH, MEDIUM, LOW.', 'Confirm a ticket marked "🚨 SCAM" (someone posted a scam aimed at that person) sits at the top of the HIGH group even if its own badge is lower, but below any URGENT ticket.', 'Within one priority, confirm 🚨 SCAM comes first, then "🛠 ENGINEER", then "🙋 needs a human", then "⚠️ possibly wrong answer", then the rest by latest activity, and that none of them jumps above a higher priority.'],
      },
      {
        id: "SR-008",
        label: "Active / Closed filter",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/triage.spec.ts",
        steps: ['In the Tickets tab, click "Closed".', 'Confirm only resolved/dismissed tickets show, or "No closed tickets." if there are none.', 'Click "Active" to go back.'],
      },
      {
        id: "SR-009",
        label: "Bad actors are ranked by risk; flagged users are marked; actions are disabled without the token",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/triage.spec.ts",
        steps: ['Click the "Bad actors" tab.', "Confirm people are sorted by the number on the right (risk), highest first, each with a bar and label chips.", 'Confirm anyone above the threshold shows "FLAGGED" in red.', 'Without the admin token, confirm "Timeout 10m" buttons are visible but greyed out.'],
      },
      {
        id: "SR-068",
        label: "Clicking a bad actor opens their profile: risk over time, flagged messages first, then all messages",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/triage.spec.ts (including a new flag streaming into an open profile)",
        steps: [
          'In "Bad actors", click a person’s name.',
          'Confirm a profile opens with risk now, flagged and total message counts, and their label chips.',
          'Confirm the "Risk over time" chart jumps at each flagged message and decays between them, with a dashed "flagged at 25" line. Hover it and confirm a readout of the risk at that moment.',
          'Click a dot on the chart and confirm the matching flagged message is highlighted and scrolled into view.',
          'Confirm "Flagged messages" (with "+N risk" and the reason) comes before "All messages", and messages from every channel are listed.',
          'Click a #channel on a message and confirm the profile closes and the feed shows that channel.',
          'On a phone, confirm the profile opens full width.',
        ],
      },
      {
        id: "SR-093",
        label: "Every member name opens their profile: feed, ticket cards, Audit and every name in a ticket",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/profile.spec.ts (feed avatar and name, ticket card name, drawer heading, message and answer names, Audit, setting an org) and e2e/mobile.spec.ts (phone)",
        steps: [
          'In the feed (#help), click powder-a-poweruser’s round avatar on their message. Confirm a profile opens with "risk now" 0, "Nothing flagged, so no risk has been recorded." instead of a chart, and their messages under "All messages".',
          'Close it and click the name "newton-a-newcomer" above their message: their profile opens too. Close it; on a reply below, click the name after "↪": the replied-to person’s profile opens.',
          'Close it. In the Tickets tab, click the name at the top right of the "Duplicate Pro plan charge" card (fiona-a-feature-fan): their profile opens and the ticket does not. Close it and click the card’s title: the ticket opens.',
          'Close it. In the Tickets tab, open "Connecting app to Postgres". Click "newton-a-newcomer" in the "From newton-a-newcomer" heading: newton’s profile opens on top of the ticket. Click × (or press Escape): the ticket is still open underneath. Click the name on a message card under "From newton-a-newcomer": the same profile opens. Close it and press Escape again: the ticket closes.',
          'Click "Closed", open "Postgres connection refused from service" (or any ticket with a community answer) and click the answerer’s name above their answer: their profile opens over the ticket.',
          'Close both. In "Audit", click the member’s name in an entry such as "Timeout scallywag-a-scammer": their profile opens. The "by …" moderator name is not a link.',
          UNLOCK,
          'Open powder-a-poweruser’s profile, click "Set" next to "🏢 Organisation", type "Powder Labs", click Save. Confirm it shows "Powder Labs", and that powder still isn’t listed under "Bad actors".',
          "On a phone, tap an avatar in the feed: the profile opens full width; tap × to get back to the feed.",
        ],
      },
      {
        id: "SR-069",
        label: "A 🚨 SCAM ticket shows the scam message itself; the poster's name opens their profile",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/triage.spec.ts",
        steps: ['Open a ticket marked "🚨 SCAM" (in the demo, "Connecting app to Postgres"; live, run the Raid scenario).', "Under the red banner, confirm the scam message is shown with who posted it, when, and the AI's reason.", "Click the poster's name and confirm their Bad actors profile opens."],
      },
      {
        id: "SR-072",
        label: "Helpers: members whose answers are reliably right, with a suggested Helper role a moderator can grant",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/insights.spec.ts (plays the bot for the role grant; the real Discord role is manual)",
        steps: [
          'Click the "Helpers" tab. Confirm powder-a-poweruser is first with "⭐ SUGGESTED HELPER", their ✅/◐/⚠️ counts and a score, and that fiona-a-feature-fan (more wrong answers than right) isn\'t listed.',
          "Click powder-a-poweruser and confirm their profile opens (even though they aren't a bad actor) with a helpfulness stat and \"Community answers checked\", each answer showing its ticket and verdict.",
          'With the Admin token, click "⭐ Grant Helper role". Confirm it reads "Granting…", then "⭐ Helper role granted" once the bot has done it (or "Failed: …" with a Retry).',
          "Live: confirm the member now has a teal \"Helper\" role in Discord (the bot creates it the first time), and the Audit tab lists the grant.",
        ],
      },
      {
        id: "SR-073",
        label: "Trends: repeat issues over 30 days and what keeps coming up",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/insights.spec.ts",
        steps: [
          'Click the "Trends" tab. Confirm "database" is first with "11 in 30d · threshold 8" and "🔁 Repeat issue", a weekly bar chart (hover a bar for its count), and "Keeps coming up: postgres ×…".',
          "Click an example ticket and confirm it opens.",
        ],
      },
      {
        id: "SR-074",
        label: "Trends opens with human contact (IOPS): first reply time, answered within an hour, answers, resolutions",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/insights.spec.ts",
        steps: [
          'Click "Trends". Confirm a "Human contact · last 7 days" row with four numbers: first human reply, answered within 1h, answers / day, resolved / day.',
          "Hover each number and confirm the tooltip says how it's counted. Confirm \"answered within 1h\" is red under 50%, amber under 80%, green otherwise.",
          'With the Admin token, open a ticket with no reply and click "Open ticket thread in Discord". Once the bot has opened it, confirm "answered within 1h" goes up.',
        ],
      },
      {
        id: "SR-075",
        label: "Browser notifications: off until turned on; each kind can be switched off; clicking one opens the ticket",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/notify.spec.ts (with a stand-in for the browser's Notification API; real OS notifications are manual)",
        steps: [
          'Click 🔕 in the header, then "Turn on notifications", and allow them when the browser asks. The icon becomes 🔔.',
          "Untick one kind, e.g. \"Possibly wrong answers\". Switch to another tab.",
          "Run the Outage scenario from the Admin panel. Confirm system notifications for the possible incident and urgent tickets, and none for the kind you unticked.",
          'From an account with no risk, post a scam in #help (no ticket needed). Confirm "⚑ <name> marked: Scammer". Someone who was flagged days ago and has cooled off below the threshold gets "⚑ <name> over the flag threshold" when they offend again.',
          "Click a notification and confirm the dashboard comes to the front with that ticket open.",
          "Reload and confirm your choices are remembered. Block notifications in the site settings and confirm the menu explains how to allow them.",
        ],
      },
      {
        id: "SR-079",
        label: "Self-serve help: the docs offer shows on the ticket; \"still need help\" escalates and notifies; \"solved\" resolves",
        phase: "dashboard",
        e2e: "partial",
        e2eNote: "e2e/selfserve.spec.ts (matchDocs, the bot's findHelp and answerHelp against the e2e database; the Discord reply and buttons are SR-082)",
        steps: [
          'Confirm ticket "Connecting app to Postgres" shows "📚 docs sent". Open it: "📚 The bot offered" lists PostgreSQL and variables docs, linking to docs.railway.com.',
          'After an asker presses "🙋 I still need help" (SR-082), confirm "🙋 needs a human", priority up one level, and (with notifications on) "🙋 <name> still needs help".',
          'After "✅ That solved it", confirm the ticket moves to Closed marked "✅ self-served".',
        ],
      },
      {
        id: "SR-080",
        label: "A /ticket request shows as a ticket with no thread, and staff can open one",
        phase: "dashboard",
        e2e: "partial",
        e2eNote: "e2e/selfserve.spec.ts (the bot's createRequestTicket, findHelp and recordOffer; the Discord side is SR-082)",
        steps: [
          'After SR-082, confirm the new ticket with your summary in the queue, "📚 docs sent" if docs were offered, and no "● thread open".',
          'Signed in with "Sign in with Discord" (not the admin token, which has no Discord account to add), open it and click "Open ticket thread in Discord": confirm a private thread "🎫 #N …" in that channel with both the member and you in it, and the bot\'s pick-up message.',
        ],
      },
      {
        id: "SR-081",
        label: "Organisations: tag members from their profile (a new or an existing org); tickets show the org and list the org's other open tickets",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/selfserve.spec.ts",
        steps: [
          'Confirm "Production 502s after deploy" shows "🏢 Acme Rockets". Open it: a "🏢 Acme Rockets" box lists "Connecting app to Postgres" (newton, same org). Click it to open that ticket.',
          'With the Admin token, open someone\'s profile, click "Set" next to "🏢 Organisation", type a name, Save. Confirm it shows, and their open tickets now carry the tag.',
          'Open another member\'s profile, click "Set" next to "🏢 Organisation" and type "acme": confirm an "Existing:" row below the box offers "Acme Rockets". Click it (it fills the box), then Save. Confirm "Acme Rockets" shows, spelled as on Founder Fred\'s ticket.',
        ],
      },
      {
        id: "SR-010",
        label: "The Unanswered filter in Tickets lists tickets nobody has replied to and no moderator has picked up",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/triage.spec.ts (filter contents and order, no tickets with a thread, leaving it live when a thread opens or an answer is checked, empty state, wrong answer still on its card)",
        steps: [
          'In the Tickets tab, click "Unanswered" (between "Active" and "Closed").',
          'Confirm every card shows "no reply" at the bottom right, in the same order as under "Active" (urgent first). Closed tickets, tickets with a checked community answer and tickets showing "● thread open" are not listed.',
          UNLOCK,
          'Open one of them and click "Open ticket thread in Discord" (needs the bot running; the e2e spec simulates this). Once the bot opens the thread, the card shows "● thread open" and leaves "Unanswered" (replies now happen in the thread).',
          'Confirm a ticket with a "⚠️ possibly wrong answer" (e.g. "Connecting app to Postgres") is not here: click "Active" and confirm it is there, with an amber background, second, right under the urgent ticket (its 🚨 scam ranks it as high).',
          'When every open ticket has a reply or a thread, "Unanswered" shows "Every open ticket has a reply or a thread."',
        ],
      },
      {
        id: "SR-100",
        label: "Tickets can be sorted by Newest (most recently opened first) in every filter; the choice is remembered",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/triage.spec.ts (reorder, card shows \"opened\", live update and a new ticket, Unanswered keeps it, reload) and e2e/mobile.spec.ts (phone fit)",
        steps: [
          OPEN,
          SEED,
          'In the Tickets tab with "Active" selected, find the sort dropdown at the right of the "Active / Unanswered / Closed" row. It says "Priority" and the urgent ticket is at the top.',
          'Choose "Newest". Confirm the cards reorder so the most recently opened ticket is first, and each card\'s time now reads "opened … ago" (when the ticket was opened) instead of the last-activity time.',
          'Click "Unanswered", then "Closed". Confirm the dropdown still says "Newest" and both lists are newest first.',
          "Reload the page. Confirm the dropdown still says \"Newest\" (it's remembered in this browser).",
          'Choose "Priority" to go back: the urgent ticket is first again.',
          'On a phone, tap "Triage": the dropdown fits on the same row as the filters, with nothing scrolling sideways.',
        ],
      },
      {
        id: "SR-011",
        label: "Incident banner appears when 3 people report deploy problems",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/triage.spec.ts (seeded incident); the live trigger is SR-050",
        steps: [
          OPEN,
          SEED,
          'Confirm a red banner under the header reading "Possible incident: deploy", then "3 people reported deploy problems within minutes · 3 tickets · started … ago".',
          'Without signing in, confirm "Mark resolved" on the banner is greyed out. (Resolving it is SR-016.)',
        ],
      },
      {
        id: "SR-032",
        label: "Header stats match reality",
        phase: "dashboard",
        e2e: "none",
        e2eNote: "Values depend on wall-clock windows; not asserted yet.",
        steps: [
          OPEN,
          'On desktop, read the stats in the header: "msgs / min", "mood (1h)" (😊 / 😐 / 😠 and a number), "open tickets", "flagged" and "AI spend today" ("$0.012 / $1.00": spent today / the daily budget). On a phone they scroll sideways under the header.',
          'Confirm "open tickets" matches the number on the "Tickets" tab and "flagged" matches the number on the "Bad actors" tab (the people marked FLAGGED).',
          'Post a few messages in Discord and confirm "msgs / min" rises within ~10 seconds (the stats refresh every 10 s).',
          'When today\'s spend reaches the budget, confirm "AI spend today" turns red (SR-063).',
        ],
      },
      {
        id: "SR-107",
        label: "Audit tab: every moderator action, newest first, with its status (pending / done / failed), who asked and the bot's result",
        phase: "dashboard",
        e2e: "none",
        e2eNote: "Single audit rows are asserted inside the SR-017, SR-018, SR-076 and SR-088 specs (e2e/admin.spec.ts, e2e/moderate.spec.ts, e2e/bans.spec.ts); the tab as a whole (order, empty state, colours) isn't.",
        steps: [
          OPEN,
          SEED,
          'In the right column, click the "Audit" tab. On a freshly seeded local database it says "No moderator actions yet."; production lists everything moderators have done.',
          UNLOCK,
          'In "Bad actors", click "Timeout 10m" on trinny-a-troll. In "Audit", confirm a new row at the top: amber "pending", "Timeout trinny-a-troll", "just now", and "by Admin token" (or "by <your name>" when signed in with Discord).',
          'With the bot running (production), confirm the row turns green "done" with the bot\'s result (e.g. "timed out trinny-a-troll for 10m"), or red "failed" with Discord\'s reason. Locally there is no bot, so it stays "pending".',
          'Confirm the other kinds read as they should: "Open thread for ticket #N", "Ban <name>", "Helper role for <name>", and the Discord-side "Unbanned: <name>" and "Rejoined after a ban: <name>".',
        ],
      },
    ],
  },
  {
    key: "moderator",
    title: "Moderator actions (ADMIN_TOKEN)",
    items: [
      {
        id: "SR-012",
        label: "A wrong moderator token is rejected",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/admin.spec.ts",
        steps: [
          OPEN,
          'Click "🔑 Admin" (top right). If you see "Sign in with Discord", open "Use the admin token instead" below it; locally the token box is already open.',
          'Type any wrong value into the "ADMIN_TOKEN" box and click "Save".',
          'Confirm a red error toast appears at the bottom of the screen, the drawer does not say "Signed in as …", and the header button still reads "🔑 Admin".',
        ],
      },
      {
        id: "SR-013",
        label: "The right token unlocks actions and is remembered after a reload",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/admin.spec.ts",
        steps: [
          UNLOCK,
          'Reload the page. Confirm the header button now reads "⚙ Admin", and that "Mark resolved" on the incident banner and "Timeout 10m" in "Bad actors" are clickable.',
          'Open "⚙ Admin" and click "Sign out". Confirm the button goes back to "🔑 Admin" and those buttons are greyed out again.',
        ],
      },
      {
        id: "SR-084",
        label: "Moderator sessions: only Discord moderators qualify, signed sessions are checked, and the Audit tab names who acted",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/auth.spec.ts (sessions minted with the e2e SESSION_SECRET; the Discord round trip is SR-085)",
        steps: [
          `Without Discord sign-in configured (local dev), click "🔑 Admin": confirm "Discord sign-in isn't set up in this environment" and the admin token box open.`,
          "Sign in with the token, time out a bad actor, and confirm the Audit tab shows \"by Admin token\".",
          "With Discord sign-in configured, see SR-085.",
        ],
      },
      {
        id: "SR-088",
        label: "Bans follow Discord: an unban or rejoin clears ⛔ Banned, is audited, and a rejoin notifies",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/bans.spec.ts (the bot's recordUnban and recordRejoin against the e2e database; the Discord events are SR-089)",
        steps: [
          "Without Discord: run `npx playwright test -g SR-088`. It plays the bot's part (an unban in Discord, then a banned member rejoining) against a real dashboard; confirm it passes.",
          'What it checks, and what to look for live: a member banned from the dashboard shows "⛔ Banned" in their profile\'s Moderate box. When they are unbanned in Discord, that clears without a reload and the "Audit" tab shows "Unbanned: <name>" by Discord.',
          'When a banned member rejoins, "Rejoined after a ban: <name>" appears in "Audit", and with notifications on (🔕 → "Turn on notifications") a "⛔ <name> rejoined after a ban" notification fires.',
          "To check it against the real Discord server, follow SR-089.",
        ],
      },
      {
        id: "SR-090",
        label: "Connect Linear: the link shows on the moderator, Disconnect removes it, and Create Linear issue refuses where Linear is off",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/linear-auth.spec.ts (Linear is off in e2e; the real OAuth and issue creation are SR-091)",
        steps: [
          "Locally, where Linear and Discord sign-in are off by default:",
          UNLOCK,
          'Open "⚙ Admin" again: confirm there is no "Connect Linear" row (it is only offered to moderators who signed in with Discord, where Connect Linear is set up).',
          'Open any ticket with no "◆ RAI-…" link: confirm there is no "◆ Create Linear issue" button, because Linear isn\'t connected in this environment.',
          'On production, signed in with "Sign in with Discord": the Admin drawer shows "◆ Connect Linear so issues you create are assigned to you". Once connected it reads "Linear: <your name> · issues you create are assigned to you" with "Disconnect"; clicking "Disconnect" brings back "Connect Linear". The full round trip is SR-091.',
          "`npx playwright test -g SR-090` checks all of this, plus a tampered or expired Linear sign-in being refused.",
        ],
      },
      {
        id: "SR-086",
        label: "Previews keep Discord and Linear off unless LIVE_INTEGRATIONS overrides",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/preview.spec.ts (liveIntegrations across environment names; the real PR environment is SR-087)",
        steps: [
          "Run `npx playwright test -g SR-086`: it checks the rule for each environment name (unset or production: on; a PR environment: off; LIVE_INTEGRATIONS=on/off wins). Confirm it passes.",
          'Locally, start the API with RAILWAY_ENVIRONMENT_NAME=pr-1 and any non-empty LINEAR_API_KEY and LINEAR_TEAM_KEY (`npm run dev -w @radar/api`). Confirm its log says "[linear] off in the pr-1 environment (previews don\'t file issues; LIVE_INTEGRATIONS=on overrides)". Stop it afterwards.',
          "To check a real PR environment (bot offline, no Linear issues), follow SR-087.",
        ],
      },
      {
        id: "SR-014",
        label: "Resolve moves a ticket to Closed",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/admin.spec.ts",
        steps: [
          UNLOCK,
          'In the "Tickets" tab (filter "Active"), click a ticket, e.g. "Duplicate Pro plan charge".',
          'Click "Resolve". Confirm the line above the title (ticket number, priority, category) now ends "· Resolved" and the "Resolve" button is gone.',
          'Close the panel with ×. Confirm the ticket is gone from "Active" and listed under "Closed".',
        ],
      },
      {
        id: "SR-015",
        label: "Dismiss suggestion",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/admin.spec.ts",
        steps: [
          UNLOCK,
          'Open a ticket whose header line ends "· Suggested" (a suggestion nobody has acted on yet), e.g. "502 errors after deploy".',
          'Click "Dismiss suggestion". Confirm the header line now ends "· Dismissed" and the ticket moves to "Closed".',
        ],
      },
      {
        id: "SR-016",
        label: "Mark resolved clears the incident banner",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/admin.spec.ts",
        steps: [
          "Open the dashboard in two browser tabs.",
          UNLOCK,
          'In one tab, click "Mark resolved" on the red "Possible incident: deploy" banner. Confirm the banner disappears in both tabs without reloading.',
        ],
      },
      {
        id: "SR-017",
        label: "Open ticket thread is queued and shows in the Audit tab",
        phase: "dashboard",
        e2e: "partial",
        e2eNote: "e2e/admin.spec.ts checks the queue + audit row only; the Discord side is SR-033.",
        steps: [UNLOCK, 'Open a ticket and click "Open ticket thread in Discord". Confirm it changes to "Opening thread…".', 'Click the "Audit" tab: confirm "Open thread for ticket #N" with status pending (or done if the bot is running).'],
      },
      {
        id: "SR-018",
        label: "Timeout 10m is queued, shows in the Audit tab, and the button shows the result",
        phase: "dashboard",
        e2e: "partial",
        e2eNote: "e2e/admin.spec.ts checks the queue, the audit row, and the button's states (with the bot's result written directly); e2e/moderate.spec.ts checks the countdown with a slow browser clock; the Discord side is SR-034.",
        steps: [UNLOCK, 'In "Bad actors", click "Timeout 10m" on someone.', 'Confirm the button changes to "Timing out…" and is disabled.', 'In "Audit", confirm "Timeout <name>".'],
      },
      {
        id: "SR-076",
        label: "Ban asks to confirm, is queued for the bot and audited, and replaces the timeout button once done",
        phase: "dashboard",
        e2e: "partial",
        e2eNote: "e2e/moderate.spec.ts checks the confirm step, the queue, the audit row and the button's states (with the bot's result written directly); the Discord side is SR-078.",
        steps: [UNLOCK, 'In "Bad actors", click "Ban" on someone. Confirm it changes to "Confirm ban?" and nothing is sent; wait 4 seconds and confirm it goes back to "Ban".', 'Click "Ban" then "Confirm ban?". Confirm "Banning…", then in "Audit" a "Ban <name>" row.'],
      },
      {
        id: "SR-077",
        label: "Profile Moderate box: timeout (1m to 1 week), ban or Helper, an optional message, then Send",
        phase: "dashboard",
        e2e: "partial",
        e2eNote: "e2e/moderate.spec.ts checks the options, the lengths, what's queued (length and message) and the states; the DM is SR-078.",
        steps: [
          UNLOCK,
          'Click a name in "Bad actors". In the profile, confirm a "Moderate" box with three options: ⏱ Timeout, ⛔ Ban, ⭐ Helper, and "Send" greyed out.',
          'Pick ⏱ Timeout. Confirm a length dropdown (1m, 5m, 10m, 30m, 1h, 6h, 24h, 1 week) and a "Message to <name> (optional)" box. Pick 1h, type a message, click "Time out for 1h".',
          'Pick ⛔ Ban and confirm Send asks "Confirm: ban <name>?" before sending.',
        ],
      },
      {
        id: "SR-094",
        label: "A 🚨 SCAM ticket's alert has a Moderate box under the scam message: timeout or ban the poster, no Helper option",
        phase: "dashboard",
        e2e: "partial",
        e2eNote: "e2e/moderate.spec.ts checks the box shows in the 🚨 ticket's drawer, has no Helper option, is off when signed out, and queues a timeout with its length, message and target; the Discord side is SR-078.",
        steps: [
          'Without unlocking Admin, open the ticket marked "🚨 SCAM" (in the demo, "Connecting app to Postgres"). Under the scam message in the red banner, confirm a "Moderate" box with only ⏱ Timeout and ⛔ Ban (no ⭐ Helper), both greyed out, and "Unlock with the admin token to moderate."',
          UNLOCK,
          'Open the ticket again. In the box under the scam message, pick ⛔ Ban, click "Ban <poster>" and confirm it changes to "Confirm: ban <poster>?" (don\'t click it). Pick ⛔ Ban again to deselect it.',
          'Pick ⏱ Timeout, leave the length at 10m, type a message in "Message to <poster> (optional)" and click "Time out for 10m". Confirm the button shows "Timing out…" (without the bot it stays there). Once the bot does it, the button goes back to "Send" and a "⏱ Timed out · N left" chip appears at the top right of the box.',
        ],
      },
      {
        id: "SR-033",
        label: "With the bot running, Open ticket thread really opens a Discord thread",
        phase: "live",
        detail: "The bot adds the moderator who clicked only when they signed in with Discord; with the admin token it has no Discord account to add.",
        steps: [
          'Do SR-017 against the live dashboard, signed in with "Sign in with Discord", on a ticket from a message in a channel you have muted (e.g. #deployments).',
          'In Discord, confirm a thread named "🎫 #N <title>" on the original message, where the bot tags the person and posts the summary and priority, and that you were added to it (it shows in your thread list without opening the channel).',
          'Back on the dashboard, confirm the Audit row turns "done" with "opened thread …; added <your name>" and the ticket shows "✓ Thread open in Discord".',
          'Do the same for a /ticket request (SR-080): confirm the private thread has both the member and you in it.',
        ],
      },
      {
        id: "SR-034",
        label: "With the bot running, Timeout 10m really times the member out",
        phase: "live",
        detail: "The bot's role must be above the member's highest role, or Discord answers Missing Permissions (shown in Audit).",
        steps: ["Do SR-018 on a persona bot (e.g. the troll).", 'Within a few seconds, confirm the button becomes "⏱ Timed out · 10m left" and counts down.', "In Discord, confirm the member shows as timed out.", 'Confirm the Audit row says "done" with "timed out <name> for 10m".', 'If it fails, confirm the row shows "Failed: <the reason Discord gave>" with a "Retry timeout" button.'],
      },
      {
        id: "SR-078",
        label: "With the bot running, Ban, a longer timeout, the Helper role and the message to the member really happen in Discord",
        phase: "live",
        detail: "Needs Ban Members and Manage Roles on the bot's role, and the bot's role above the member's highest role and above \"Helper\".",
        steps: [
          'From a persona\'s profile, time them out for 5m with a message. Confirm Discord shows the timeout, the server audit log shows your message as the reason, and the Audit row says "DM sent" or "DM not delivered".',
          'Grant ⭐ Helper with a message. If it fails, confirm the Audit row names the cause (missing Manage Roles, or "Helper" is above the bot\'s role), fix it, and Retry.',
          "Ban a persona you can re-invite. Confirm they're banned in Server Settings → Bans, and the row shows \"⛔ Banned\". Unban them in Discord afterwards.",
        ],
      },
      {
        id: "SR-035",
        label: "Reply assist: talking points, freshen up your draft, copy-only",
        phase: "live",
        detail: "Calls Claude Sonnet; about $0.01 per use.",
        steps: [
          UNLOCK,
          "Open a ticket, ideally one with a ⚠️ community answer.",
          'Under "Reply assist", click "✨ Suggest talking points". Confirm 3–5 short bullets (not a drafted reply); if an answer was wrong, one bullet says how to correct it kindly.',
          'Confirm the reply box is empty ("Write your reply in your own words…"). Type a rough reply.',
          'Click "🪄 Freshen up". Confirm "Suggested edits to your draft" shows a word-level diff, then try "Accept edits" and "Keep mine".',
          'Click "Copy reply". Confirm there is no send button anywhere.',
        ],
      },
    ],
  },
  {
    key: "mobile",
    title: "Phone layout",
    items: [
      {
        id: "SR-019",
        label: "Nothing overflows sideways; bottom Feed/Triage bar; Admin on screen",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/mobile.spec.ts (iPhone 13)",
        steps: ["Open the dashboard on a phone.", "Try to swipe the page sideways: it shouldn't move.", 'Confirm a bottom bar with "💬 Feed" and "🎫 Triage", and the Admin button visible top right.'],
      },
      {
        id: "SR-020",
        label: "The bottom bar switches between feed and triage",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/mobile.spec.ts",
        steps: ['Tap "🎫 Triage": tickets show and the feed is hidden.', 'Tap "💬 Feed": the feed comes back.', "Confirm Triage shows the active ticket count and a red dot when anyone is flagged or an answer looks wrong."],
      },
      {
        id: "SR-021",
        label: "☰ opens the channel drawer from the left; picking a channel closes it",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/mobile.spec.ts",
        steps: ['In the feed, tap "☰" next to the channel name.', "Confirm a drawer slides in from the left with channels under their categories.", 'Tap "# deployments": the drawer closes and the feed shows #deployments.'],
      },
      {
        id: "SR-022",
        label: "#triage deep-links straight to the triage pane",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/mobile.spec.ts",
        steps: [
          "On a phone (or a phone-sized browser window), open https://web-production-53dfcafc.up.railway.app/#triage (locally http://localhost:5173/#triage). Confirm it opens on the Tickets list with \"🎫 Triage\" selected in the bottom bar.",
          'Tap "💬 Feed": confirm the address loses "#triage". Tap "🎫 Triage": it comes back.',
        ],
      },
      {
        id: "SR-023",
        label: "Tickets open full-width",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/mobile.spec.ts",
        steps: ["On a phone, open any ticket. Confirm it fills the screen and closes with ×."],
      },
      {
        id: "SR-036",
        label: "Real phone: swipe gestures and notch / home-bar spacing",
        phase: "dashboard",
        e2e: "none",
        e2eNote: "Touch swipes and safe areas need a real device.",
        steps: ["On an iPhone or Android phone, swipe right from the very left edge of the feed: the channel drawer opens.", "Swipe left on the drawer (or tap outside it): it closes.", "Confirm the header isn't under the notch and the bottom bar isn't under the home indicator."],
      },
    ],
  },
  {
    key: "linear",
    title: "Linear",
    items: [
      {
        id: "SR-024",
        label: "Tickets with a Linear issue show its identifier and a link",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/linear.spec.ts",
        steps: ['Find an urgent or high ticket created since Linear was enabled. Confirm "◆ RAI-n" in its row.', 'Open it: confirm a "◆ RAI-n in Linear ↗" link that opens the issue.'],
      },
      {
        id: "SR-025",
        label: "Done in Linear resolves the ticket live; reopening brings it back",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/linear.spec.ts (correctly signed simulated webhooks)",
        steps: [
          'Move a synced issue (one whose ticket shows "◆ RAI-n") to Done in Linear.',
          'Within a few seconds, without reloading, confirm the ticket leaves "Active" and appears under "Closed".',
          'Move it back to In Progress; the ticket returns to "Active".',
          "Without Linear: `npx playwright test -g SR-025` sends correctly signed webhooks the way Linear does and checks the same thing.",
        ],
      },
      {
        id: "SR-026",
        label: "Webhooks with a bad signature or an old timestamp are rejected",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/linear.spec.ts",
        steps: ["Run: curl -X POST -H 'content-type: application/json' -d '{}' https://api-production-ea6c4345.up.railway.app/webhooks/linear", "Confirm HTTP 401."],
      },
      {
        id: "SR-047",
        label: "A new urgent/high ticket creates exactly one Linear issue, and status syncs both ways",
        phase: "live",
        steps: [
          UNLOCK,
          'Run "▶ Outage morning" from the Admin drawer (or post an urgent problem in #deployments).',
          'In Linear team RAI, confirm one issue per urgent/high ticket: priority Urgent/High, labels "sturts-station" and the category, the Discord messages quoted with links, state Todo.',
          "Post a follow-up from the same person: confirm it lands as a comment on the same issue.",
          'On the dashboard, click "Resolve": the issue moves to Done. In Linear, move another to Canceled: its ticket shows as dismissed.',
        ],
      },
    ],
  },
  {
    key: "docs",
    title: "Engineering docs (/docs)",
    items: [
      {
        id: "SR-027",
        label: "Every docs page renders with all code references resolved",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/docs.spec.ts",
        steps: ['Open /docs (📖 in the dashboard header). Confirm the intro says "All N code references were resolved against <commit>".', "Open each doc. Confirm no red ⚠ chips or red banner, and that chips open GitHub at that line."],
      },
      {
        id: "SR-067",
        label: "Glossary: one searchable table from feature to code",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/docs.spec.ts",
        steps: ['Open /docs/glossary. Press "/" and type a feature, e.g. "replay" or "scam".', "Confirm only matching rows remain with a match count, that file names (e.g. linear.ts) match too, and that each row's code link opens the exact line."],
      },
      {
        id: "SR-028",
        label: "Dashboard ↔ docs navigation",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/docs.spec.ts",
        steps: ['Click "📖" in the dashboard header, open "Live streaming", then click "← Dashboard". Confirm you land back on a live dashboard.'],
      },
      {
        id: "SR-029",
        label: "Docs fit a phone screen",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/mobile.spec.ts",
        steps: ['On a phone, open /docs/streaming. Confirm no sideways scrolling of the page; the diagram scrolls inside its box; "On this page" opens the section list.'],
      },
      {
        id: "SR-108",
        label: "Code chips in the docs: GitHub at the built commit on the live site; VS Code, Cursor or GitHub in dev; ⧉ copies path:line",
        phase: "dashboard",
        e2e: "none",
        e2eNote: "e2e/docs.spec.ts checks every chip resolves (SR-027), not where it opens or the copy button.",
        steps: [
          "Open https://web-production-53dfcafc.up.railway.app/docs/overview.",
          'Hover a chip such as "⌘ startHub:NN": the tooltip shows the file, line and the text it matched. Click it: GitHub opens in a new tab at that line, on the commit named at the top of /docs ("resolved against <commit>").',
          'Click the ⧉ right after a chip: it briefly turns into ✓, and pasting gives "path/to/file.ts:NN".',
          'Locally (`npm run dev -w @radar/web`, then http://localhost:5173/docs/overview), confirm an "Open refs in" switch with "VS Code", "Cursor" and "GitHub". Pick "VS Code" and click a chip: VS Code opens the file at that line. Reload: your choice is remembered.',
        ],
      },
    ],
  },
  {
    key: "devtools",
    title: "Dev tools",
    items: [
      {
        id: "SR-064",
        label: "QA checklist: each item opens its steps, marks persist, filters and search work (including Untested), Clear all resets",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/checklist.spec.ts and e2e/mobile.spec.ts (steps fit a phone)",
        detail: "Available in `vite dev`, and in a build only with VITE_DEV_TOOLS=true (production's web service sets it); otherwise /dev/checklist shows Not found.",
        steps: [
          "Open https://web-production-53dfcafc.up.railway.app/checklist (or /dev/checklist; locally http://localhost:5173/checklist).",
          'On SR-004, click "Steps (4)" at the right of the row. Confirm numbered steps open underneath, across the full width of the row, and the button now reads "Hide". Click the item\'s title instead: the steps close again.',
          'Click "Expand all steps" (next to "Clear all"): every visible item opens and the button reads "Collapse all steps". Click it to close them all.',
          "On any item, click ✓, then ✕ and ! on another. Confirm the counters under the title update.",
          "Reload: the marks are still there.",
          'Set the phase filter to "Live systems": only items tagged LIVE remain. Set it back to "All phases" and type "linear" in "Filter items…": only items that mention Linear (in the title or the steps) remain.',
          'Clear the search and set "Result" to "Untested": only items with no ✓, ✕ or ! remain. Set it to "Failed": only the ✕ items remain.',
          'Click "Clear all" and confirm: every mark is gone.',
          "On a phone, open an item's steps: they wrap inside the screen (long URLs and commands included), with nothing scrolling sideways.",
        ],
      },
      {
        id: "SR-109",
        label: "`npm run seed` fills a local dashboard with the demo (no Discord or Claude needed), and can be run again",
        phase: "dashboard",
        e2e: "none",
        e2eNote: "Not a spec of its own, but every spec starts from this seed (reset() in e2e/db.ts runs scripts/seed-demo.ts), so a broken seed fails the whole suite.",
        steps: [
          "In a fresh clone: `npm install`, `cp .env.example .env`, then `npm run db` in its own terminal (leave it running) and `npm run migrate`.",
          "Run `npm run seed`, then `npm run dev -w @radar/api` and `npm run dev -w @radar/web` in two more terminals, and open http://localhost:5173.",
          'Confirm #help shows newton-a-newcomer\'s "hi all! how do i connect my node app…" question, the Tickets tab lists "Production 502s after deploy" (urgent) first, the red "Possible incident: deploy" banner shows, and scallywag-a-scammer is FLAGGED in "Bad actors".',
          'Click "Trends": confirm weekly bars going back eight weeks.',
          "Run `npm run seed` again and reload: it succeeds and adds another round of the demo traffic (each run uses fresh message ids), without touching anything that isn't demo data.",
        ],
      },
    ],
  },
  {
    key: "discord",
    title: "Discord bot and pipeline",
    items: [
      {
        id: "SR-040",
        label: "A message in a watched channel reaches the dashboard and gets analyzed",
        phase: "live",
        steps: ["Post a question in #help in the Discord server.", 'Confirm it appears on the dashboard within ~2 s, then within ~5 s gets "QUESTION" and a "🎫 ticket #N" link.'],
      },
      {
        id: "SR-041",
        label: "A bot restart backfills messages sent while it was down",
        phase: "live",
        steps: ["Restart the bot service in Railway (or stop the local bot).", "While it's down, post 2 messages in #help.", 'When it\'s back (logs: "backfill complete"), confirm both are on the dashboard.'],
      },
      {
        id: "SR-042",
        label: "A follow-up from the same person merges into their ticket",
        phase: "live",
        steps: ["Ask a deploy question in #deployments, then add a second message about the same problem.", 'Confirm one ticket whose "From <name>" section lists both messages, not two tickets.'],
      },
      {
        id: "SR-043",
        label: "An answer is linked to the question's ticket and graded",
        phase: "live",
        steps: ["From a second account, reply to a question in #help with an answer.", 'Open the question\'s ticket: confirm the answer under "Community answers" with a verdict chip and explanation.', "Reply with a confidently wrong answer: confirm ⚠️ and the ticket jumps to the top of Tickets."],
      },
      {
        id: "SR-044",
        label: "/engineer opens one private thread with the member and the engineer role, and no ticket",
        phase: "live",
        steps: [
          'In #help, type "/engineer" and press Enter. Confirm nothing else is asked in chat and a form opens with a topic, optional details and optional project (no category or urgency).',
          'Fill in the topic and submit. Confirm the ephemeral reply "Thanks! An engineer has been notified. Continue in #…".',
          "Confirm one private thread with you: the bot's greeting, an embed with your topic and project, the footer \"Engineers: run /e-ticket here…\", and the engineer role mentioned if ENGINEER_ROLE_ID is set (its members are added).",
          "Confirm no ticket appears on the dashboard for it, and the thread doesn't show your other tickets or risk score.",
          "Run /engineer from inside a thread: confirm the private thread opens in that thread's channel.",
        ],
      },
      {
        id: "SR-083",
        label: "/e-ticket in an /engineer thread: Claude writes a 🛠 ticket from the conversation; running it again updates it",
        phase: "live",
        detail: "Re-deploy the bot first so /e-ticket registers. Uses one Sonnet call per run (about a cent).",
        steps: [
          'Before opening the thread, post your question in #help (e.g. "my app keeps losing its Postgres connection every hour"). Then run /engineer and exchange a few messages in the thread as the member and as an engineer (another account).',
          "In the thread, run /e-ticket. Confirm a public \"🎫 Ticket #N: …\" embed with a sensible title, summary, category and priority, and the footer \"created by Claude from this conversation\".",
          'On the dashboard, confirm the ticket marked "🛠 ENGINEER", status open. Open it: "🛠 From an /engineer conversation", the summary, a write-up that mentions what was said in the thread and in #help, the project, and "Open the conversation ↗".',
          "Add a message saying it's fixed, run /e-ticket again: confirm \"Ticket updated\" with the same number, and the dashboard ticket's summary changes (no second ticket).",
          'Run /e-ticket in #help or a normal thread: confirm the ephemeral "Run /e-ticket inside a thread opened with /engineer."',
        ],
      },
      {
        id: "SR-082",
        label: "/ticket opens a form, then a ticket with a private reply offering docs; the buttons work",
        phase: "live",
        detail: "Re-deploy the bot first so the changed commands register (they're guild-scoped, so they appear immediately).",
        steps: [
          'In #help, type "/ticket" and press Enter. Confirm a form opens with category and urgency dropdowns, a summary and details.',
          'Pick database, low, summary "Can\'t connect my app to Postgres", details mentioning DATABASE_URL. Submit.',
          'Confirm an ephemeral reply only you can see: "🎫 Ticket #N is with the Railway team…", "📚 These might help" with PostgreSQL and variables docs, and two buttons. Confirm no thread was created and nothing was posted in the channel.',
          'Press "🙋 I still need help": the buttons go, the footer says it was passed to the team, and the dashboard shows "🙋 needs a human" with priority medium.',
          'Submit an urgent /ticket: confirm the reply has no docs offer.',
          'Ask a plain question in #help (e.g. "how do I set up a custom domain?"): confirm the bot replies to it with the Domains page and that another account pressing a button gets "Only @you can answer this one". Small talk gets no reply.',
        ],
      },
      {
        id: "SR-089",
        label: "Unbanning someone in Discord, or them rejoining, clears ⛔ Banned; a rejoin notifies",
        phase: "live",
        detail: "Re-deploy the bot first (it needs the GuildModeration intent; nothing to switch on in the portal).",
        steps: [
          "After the deploy, check the bot logs for \"[bans] checked N dashboard bans against Discord; M lifted\": anyone already unbanned in Discord (e.g. sparticus-a-spammer) loses \"⛔ Banned\" on the dashboard.",
          'Ban a persona from the dashboard, then unban it in Discord (Server Settings → Bans). Confirm "⛔ Banned" clears within seconds and the Audit tab shows "Unbanned: <name>" by Discord.',
          'Ban it again, unban it in Discord, and re-invite the persona bot. With notifications on, confirm "⛔ <name> rejoined after a ban", and "Rejoined after a ban: <name>" in Audit.',
        ],
      },
      {
        id: "SR-091",
        label: "Connect Linear, then Create Linear issue on a ticket: it's created and assigned to you",
        phase: "live",
        detail: "Needs LINEAR_CLIENT_ID and LINEAR_CLIENT_SECRET on the api service, and the callback registered in the Linear OAuth app (Getting started → Linear, step 4).",
        steps: [
          'Sign in with Discord. In the Admin drawer, confirm "◆ Connect Linear so issues you create are assigned to you". Click Connect Linear, approve in Linear, and confirm you return to the dashboard with "Linear connected…" and "Linear: <your name>" in the drawer.',
          'Open a low or medium ticket with no Linear issue. Confirm "◆ Create Linear issue (assign to me)". Click it: within seconds "◆ RAI-… in Linear ↗" appears. Open it in Linear: assigned to you, labels sturts-station and the category, body says "Created from Sturt\'s Station by <your name>".',
          "Click it again on the same ticket (or another tab): no duplicate issue.",
          'Disconnect Linear, create an issue on another ticket: the button reads "◆ Create Linear issue" and the issue is unassigned.',
        ],
      },
      {
        id: "SR-092",
        label: "CI gates merges and deploys: a red PR can't merge, and Railway waits for green before deploying main",
        phase: "live",
        detail: "Needs Wait for CI on the Railway services and branch protection on main (Operations → CI).",
        steps: [
          'Open any PR into main. In its Checks section, confirm "CI / typecheck", the three "CI / e2e-shard" jobs and "CI / e2e" start, and that both turn green in about 4 minutes.',
          "On a throwaway branch, break one assertion in an e2e spec and open a PR. Confirm e2e goes red with the failing test annotated, the run's Summary has a playwright-report artifact, and the merge button says required checks failed. Close the PR without merging.",
          "Merge a green PR. In Railway, the new main deployments wait (\"Waiting for CI\") until the checks finish, then build.",
        ],
      },
      {
        id: "SR-085",
        label: "Sign in with Discord: moderators get in, everyone else is refused, and actions are logged under their name",
        phase: "live",
        detail: "Needs DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET and SESSION_SECRET on the api service, and the redirect URL registered (Getting started → Discord: sign-in).",
        steps: [
          'Open the dashboard, click "🔑 Admin": confirm a "Sign in with Discord" button. Click it, approve on Discord, and confirm you land back on the dashboard with "⚙ Admin", no "#session=" left in the address bar, and "Signed in as <your name> via Discord" in the drawer.',
          'Time out a bad actor. In the Audit tab, confirm the action shows "by <your name>".',
          "Reload: confirm you're still signed in. Click Sign out: confirm \"🔑 Admin\" and disabled moderator buttons.",
          'Sign in with a Discord account that has no moderator permissions (e.g. a persona\'s human owner account without roles): confirm you return to the dashboard with "<name> isn\'t a moderator in the server…".',
          'Under "Use the admin token instead", confirm the admin token still works and actions show "by Admin token".',
        ],
      },
      {
        id: "SR-087",
        label: "A pull request gets a PR environment with demo data, and the bot stays offline there",
        phase: "live",
        detail: "Enable once: Railway → project → Settings → Environments → PR Environments.",
        steps: [
          "Open a pull request (any small change). Confirm Railway creates an environment for it and comments the preview URLs on the PR.",
          "Open the preview dashboard: confirm it loads with the demo tickets (Connecting app to Postgres, Production 502s after deploy…).",
          'In the preview\'s bot logs, confirm "[idle] bot stays offline in the … environment", and that the production bot in Discord stayed online the whole time. Simulator logs say the same; API logs say Linear is off.',
          'Sign in with the admin token on the preview (Discord sign-in isn\'t registered for preview URLs) and resolve a ticket: confirm production is unaffected and no Linear issue appears.',
          "Merge or close the PR: confirm the environment is deleted.",
        ],
      },
      {
        id: "SR-066",
        label: "/e-ticket shows on the dashboard as one 🛠 ticket linked to the thread, updated on rerun",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/engineer.spec.ts (calls the bot's saveThreadTicket and fallbackDraft against the e2e database; the Discord side is SR-083)",
        steps: [
          "Run /e-ticket in an /engineer thread (see SR-083).",
          'On the dashboard, confirm a ticket marked "🛠 ENGINEER" at the top of its priority level, already open, with "✓ Thread open in Discord".',
          'Open it: confirm the "🛠 From an /engineer conversation" box with the summary, write-up and project, and the link "Open the conversation ↗".',
          "Run /e-ticket again: confirm the same ticket is updated, not a second one.",
          "If the priority is Urgent or High, confirm a Linear issue was created for it.",
        ],
      },
      {
        id: "SR-045",
        label: "#talk-to-engineer never appears in the dashboard",
        phase: "live",
        steps: ["Confirm #talk-to-engineer isn't in the dashboard's channel list and posts there never show up in any feed."],
      },
      {
        id: "SR-046",
        label: "Classifier and answer-checker quality meet thresholds",
        phase: "live",
        detail: "npm run eval; about $0.03.",
        steps: ["Run `npm run eval` with ANTHROPIC_API_KEY set.", 'Confirm it ends with "PASS" (label F1 ≥ 75%, intent ≥ 80%, tickets ≥ 85%, every wrong answer caught).'],
      },
      {
        id: "SR-110",
        label: "Channels created, renamed, moved or deleted in Discord update the dashboard's channel list without a reload",
        phase: "live",
        detail: "Needs Manage Channels in the Discord server. Do it in a throwaway channel.",
        steps: [
          "Open the live dashboard next to Discord.",
          'In Discord, create a text channel "qa-test" under the "💬 Community" category. Within a few seconds, without reloading, confirm "# qa-test" appears under "💬 COMMUNITY" in the dashboard\'s left column.',
          'Rename it to "qa-renamed" and drag it to the top of the category: the dashboard follows both.',
          "Post a message in it: it shows in its feed like any other channel.",
          "Delete the channel: it disappears from the dashboard's list.",
        ],
      },
      {
        id: "SR-111",
        label: "The rules pre-filter labels a flood or copy-paste spam as Spammer, and settles it without asking Claude",
        phase: "live",
        detail: "From a test account you don't mind getting a spam label (it raises that account's risk).",
        steps: [
          'In #off-topic, post the same sentence of more than 15 characters three times within a few minutes (e.g. "check out my new channel for free tips").',
          'On the dashboard, confirm the second copy gets a "Spammer" chip with "⚡ rules + AI", and the third gets "Spammer 90%" with "⚡ rules" only (hover the chip: "same message posted 3 times in 10 minutes"): no Claude call for that one.',
          'Post six short messages within one minute: confirm the sixth is labelled Spammer with "⚡ rules" ("6 messages in the last minute").',
          'Open the account\'s profile from "Bad actors": the risk went up with each flagged message.',
        ],
      },
      {
        id: "SR-112",
        label: "`npm run setup-server` builds the demo server: three categories, eight channels, the rules post; safe to run again",
        phase: "live",
        detail: "Run it against your own test server (GUILD_ID and DISCORD_TOKEN of your own bot), not the demo server, unless you mean to.",
        steps: [
          "With your own bot invited to an empty test server (Getting started → Discord), run `npm run setup-server`.",
          'In Discord, confirm "📌 Info" (#announcements, #rules), "🛟 Support" (#help, #deployments, #billing) and "💬 Community" (#general, #feature-requests, #off-topic), each channel with a topic, and a "Welcome to the Railway Support Sim" rules post in #rules saying staff never DM first.',
          "Confirm it printed the channel ids (for WATCH_CHANNEL_IDS if you want to limit what's watched).",
          "Run it again: no duplicate categories, channels or rules posts.",
        ],
      },
    ],
  },
  {
    key: "simulator",
    title: "Simulator",
    items: [
      {
        id: "SR-050",
        label: "Outage morning: deploy reports trigger the incident banner",
        phase: "live",
        steps: [UNLOCK, 'Click "🔑/⚙ Admin" → under "Simulator" click "▶ Outage morning". Watch the progress bar.', "In #deployments, confirm persona bots report 502s; on the dashboard, urgent/high tickets and the red incident banner appear."],
      },
      {
        id: "SR-051",
        label: "Raid: scammer, spammer and troll get labeled and flagged",
        phase: "live",
        steps: [UNLOCK, 'Run "▶ Raid".', 'Confirm Scammer / Spammer / Mean chips on their messages and scallywag-a-scammer FLAGGED in Bad actors.'],
      },
      {
        id: "SR-052",
        label: "Normal day: the scripted wrong answer gets ⚠️",
        phase: "live",
        steps: [UNLOCK, 'Run "▶ Normal day".', "Open the newcomer's database ticket: confirm a ✅ answer, then a ⚠️ one, and the ticket at the top of Tickets."],
      },
      {
        id: "SR-113",
        label: "The Admin drawer's Simulator: scenarios are locked until you sign in and while one runs; the run's status and progress show",
        phase: "dashboard",
        e2e: "none",
        e2eNote: "Not automated: queuing a run is a single POST, and what the personas then do is SR-050 – SR-052.",
        steps: [
          OPEN,
          'Click "🔑 Admin". Under "Simulator", confirm three scenarios, "▶ Outage morning", "▶ Normal day" and "▶ Raid", each with a one-line description, all greyed out.',
          UNLOCK,
          'Open "⚙ Admin" again: the scenarios are clickable. Click "▶ Raid".',
          'Confirm a box above the scenarios with "Raid", a status ("pending" in amber until the simulator picks it up, then "running") and a progress bar, and that all three scenario buttons are greyed out while it runs.',
          'Live, with the simulator running: the bar fills as the personas post and the status turns green "done", then the buttons unlock. Locally, with no simulator, it stays "pending".',
        ],
      },
      {
        id: "SR-114",
        label: "Scenarios still run with scripted lines when Claude can't write them (no key, over budget, or a refusal), and a persona with no token is skipped",
        phase: "live",
        detail: "Changing the budget on the simulator service redeploys it; put it back afterwards.",
        steps: [
          "On the simulator service, set DAILY_LLM_BUDGET_USD=0 (or test locally with your own persona tokens and no ANTHROPIC_API_KEY).",
          UNLOCK,
          'Run "▶ Normal day". Confirm every step still posts: the personas use their scripted fallback lines (the same text every run), and the run ends "done".',
          'Restore the budget and run it again: the lines now differ between runs (Claude writes them in character from the channel history). The scammer\'s lines and the wrong answer stay scripted either way.',
          'Locally, set one persona\'s token to "" in PERSONA_TOKENS and run a scenario: confirm that persona\'s steps are skipped and the rest of the run completes.',
        ],
      },
    ],
  },
  {
    key: "deploy",
    title: "Deploy (Railway)",
    items: [
      {
        id: "SR-060",
        label: "Infrastructure as code has no unexpected drift",
        phase: "live",
        detail: "On Windows Git Bash, run the CLI's real railway.exe with _ set to it (see docs: Operations).",
        steps: ["Run `railway config plan`.", 'Confirm "Plan: 0 to add, 0 to change, 0 to destroy" or only changes you expect.'],
      },
      {
        id: "SR-061",
        label: "All services are up and healthy",
        phase: "live",
        steps: ["Run `railway service list`: all five report SUCCESS.", 'Open https://api-production-ea6c4345.up.railway.app/healthz: {"ok":true,…}.'],
      },
      {
        id: "SR-062",
        label: "The live dashboard works over mobile data",
        phase: "live",
        steps: ["Turn off Wi-Fi on a phone and open the dashboard. Confirm the green live dot and new messages streaming."],
      },
      {
        id: "SR-063",
        label: "The daily LLM budget stops spending at the cap",
        phase: "live",
        steps: [
          "Locally, set DAILY_LLM_BUDGET_USD=0 (a budget already used up) and run the API and web (`npm run dev -w @radar/api`, `npm run dev -w @radar/web`), plus the bot only if you have your own test bot token. Never run the bot locally with the production DISCORD_TOKEN.",
          'With the bot: post messages in your test server and confirm they still stream and get rule-based labels only (the "⚡ rules" marker under the card), never AI ones.',
          UNLOCK,
          'Open a ticket and click "✨ Suggest talking points": confirm an error saying the daily LLM budget is exhausted, and that "AI spend today" in the header is red.',
        ],
      },
      {
        id: "SR-115",
        label: "Watch patterns: a merge that only changes the dashboard redeploys web, not the bot (so Discord stays connected)",
        phase: "live",
        detail: "Patterns are in .railway/railway.ts: each service watches its own apps/<name>/** plus packages/shared and the lockfile; web watches all code, because the docs resolve code references at build time.",
        steps: [
          "Merge a PR that only touches files under apps/web (or wait for one).",
          'In Railway, open the project\'s production environment: confirm a new deployment for "web" only. "api", "bot" and "simulator" keep their previous deployment, and the bot\'s logs show no restart.',
          'For a PR that touches packages/shared, confirm all four services redeploy. For one that only touches README.md or other docs outside apps/, confirm nothing redeploys.',
        ],
      },
      {
        id: "SR-116",
        label: "Migrations run before the api deploys; a failed migration blocks the deploy and the previous version keeps serving",
        phase: "live",
        steps: [
          'After a merge that adds a migration (packages/shared/drizzle/00NN_….sql), open the api\'s new deployment in Railway and its "Pre-deploy" logs: confirm `npm run migrate && npm run seed:preview` ran and finished before the new version started.',
          "Confirm https://api-production-ea6c4345.up.railway.app/healthz answers {\"ok\":true,…} throughout.",
          "Only in a PR environment that has already deployed once, never production: push a commit that breaks a migration on purpose (e.g. a syntax error). Confirm the api deployment fails at pre-deploy and the previous deployment keeps serving. Revert it.",
        ],
      },
    ],
  },
];
