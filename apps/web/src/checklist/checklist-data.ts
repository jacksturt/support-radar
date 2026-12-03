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

const OPEN = "Open the dashboard: https://web-production-53dfcafc.up.railway.app (or http://localhost:5173 when running `npm run dev`).";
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
        steps: [OPEN, "In Discord, post a message in #help (or have someone else post one).", 'Without reloading, confirm it appears at the bottom of the feed within ~2 seconds with a brief purple flash, shows "analyzing…", then gains its intent tag.'],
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
        steps: [OPEN, SEED, 'In the right column, make sure the "Tickets" tab and "Active" filter are selected.', 'Confirm URGENT tickets are at the top, then HIGH, MEDIUM, LOW.', 'Confirm a ticket marked "🚨 SCAM" (someone posted a scam aimed at that person) sits at the top of the HIGH group even if its own badge is lower, but below any URGENT ticket.', 'Within one priority, confirm 🚨 SCAM comes first, then "🛠 ENGINEER", then "⚠ possibly wrong answer", and that none of them jumps above a higher priority.'],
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
        id: "SR-095",
        label: "A ticket's Discord thread shows in the ticket drawer's Thread section for signed-in moderators only, and never in the feed",
        phase: "dashboard",
        detail: "Thread messages are stored only: no Claude analysis, no labels, no budget. A ticket thread can be private, so signed out the drawer and the API don't show it. The bot side (real Discord threads, backfill) is SR-096.",
        e2e: "covered",
        e2eNote: "e2e/thread.spec.ts (the bot's real backfillThread, ingestMessage and ticketThreadParent with stand-in Discord objects; 401 signed out; the public stream leaves thread rows out; history, Refresh and the 10 s poll signed in; not in the feed; not analyzed; empty state)",
        steps: [
          OPEN,
          'Signed out, in the Tickets tab, open a ticket that shows "✓ Thread open in Discord ↗" (with demo data none has one: open a thread with SR-033 against the live dashboard first). Below "From <name>", confirm a "Thread" section that says "Sign in to read the thread…", with no messages, and "Open in Discord ↗" and "in browser" at the right of the heading.',
          UNLOCK,
          'Open the same ticket. Confirm the Thread section now lists the thread\'s messages oldest first, each with its author and how long ago, the bot\'s greeting marked "BOT", and a "Refresh" button next to the heading.',
          'Hover "Open in Discord ↗" and the green "✓ Thread open in Discord ↗" badge: both link to discord://-/channels/… (the Discord app); "in browser" links to https://discord.com/channels/….',
          "Click an author's name in the Thread section: their profile opens on top of the ticket. Close it with ×: the ticket is still open.",
          '(live: see SR-096) Post a message in that thread in Discord. Click "Refresh": it appears at the bottom. Post another and wait: it appears by itself within about 10 seconds, without closing the drawer.',
          'Close the drawer and open the channel the ticket came from in the channel list: the thread\'s messages are not in the feed, and the thread has no entry in the channel list.',
          'Open a ticket whose thread nobody has written in yet: the Thread section says "No messages in the thread yet. New ones show up here within 10 seconds." A ticket with no thread has no Thread section.',
        ],
      },
      {
        id: "SR-101",
        label: "Discord and Linear links open the apps, with an \"in browser\" link next to each; \"Open ticket thread in Discord\" opens the thread when it's ready",
        phase: "dashboard",
        detail:
          "On a computer every Discord link is discord://-/… and the Linear link is linear://…, with the website as \"in browser\". On a phone they stay https links, which the installed app picks up (a custom scheme without the app is an error in Safari), so there is no \"in browser\". Whether the app really opens is SR-102.",
        e2e: "covered",
        e2eNote: "e2e/app-links.spec.ts (hrefs and fallbacks in the drawer on desktop and on an iPhone; the thread button's request to open discord://… once the simulated bot sets the thread, read off DevTools; a click on an existing thread's links sends the join request, and the bot's real runModAction with a stand-in thread adds a moderator who isn't in it and leaves no Audit row for one who is); e2e/linear.spec.ts (SR-024's Linear href)",
        steps: [
          OPEN,
          'In the Tickets tab, open a ticket that shows "✓ Thread open in Discord ↗" and one with "◆ RAI-n in Linear ↗" (with demo data none has either: use SR-017 and SR-047 against the live dashboard first).',
          'Hover "✓ Thread open in Discord ↗": the status bar shows discord://-/channels/…. Hover the "in browser" link right after it: https://discord.com/channels/….',
          'Hover "◆ RAI-n in Linear ↗": linear://<workspace>/issue/RAI-n/…. Hover its "in browser": https://linear.app/<workspace>/issue/RAI-n/….',
          'On a 🛠 ticket, do the same for "Open the conversation ↗"; on a ticket with "📚 The bot offered", for "💬 Answered before (#n) … ↗" and "See the bot\'s reply in Discord ↗". Each has an "in browser" next to it. The "📘" Railway docs links stay plain website links.',
          UNLOCK,
          'Open a ticket without a thread and click "Open ticket thread in Discord". It says "Opening thread…" until the bot has made the thread, then turns into "✓ Thread open in Discord ↗" and the browser asks to open Discord (or Discord comes to the front).',
          'Open the dashboard on a phone (or in a browser emulating one, with a phone user agent): the same links are https links and there is no "in browser".',
          'Signed in, on a ticket that already has a thread, click "✓ Thread open in Discord ↗" (or its "in browser"): the link opens at once, and the browser\'s network tab shows a POST to /api/tickets/<id>/open-thread. Signed in with the admin token it answers {"joined":false} and the "Audit" tab gets no row.',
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
        label: "The Unanswered filter in Tickets lists the Active tickets tagged \"no reply\", in ticket order",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/triage.spec.ts (filter contents and order, leaving it live when an answer is checked, empty state, wrong answer still on its card)",
        steps: [
          'In the Tickets tab, click "Unanswered" (between "Active" and "Closed").',
          'Confirm every card shows "no reply" at the bottom right, in the same order as under "Active" (urgent first). Closed tickets and tickets with a checked community answer ("✅ answered", "❔ answered, unverified", "⚠️ possibly wrong answer") are not listed.',
          'Confirm a ticket with a "⚠️ possibly wrong answer" (e.g. "Connecting app to Postgres") is not here: click "Active" and confirm it is there, with an amber background, second, right under the urgent ticket (its 🚨 scam ranks it as high).',
          'When every active ticket has a reply, "Unanswered" shows "Every active ticket has a reply."',
        ],
      },
      {
        id: "SR-098",
        label: "Every Active ticket tagged \"no reply\" is under Unanswered, whatever its priority or kind; a Discord reply (in its thread or to its message) answers it",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/triage.spec.ts (a low ticket and a medium ticket with a thread open are listed, an answered high ticket isn't, the counts match Active, an answer removes it live) and e2e/thread.spec.ts (through the bot's real ingestMessage: a thread reply and a channel reply to the ticket's message from anyone but the asker flip the card to \"💬 replied\" live; the bot's post, the asker's own messages, a forward of the question and a reply to a non-ticket message don't; the boot sweep fixes stored thread and channel replies, a deleted question included, without touching updated_at; a checked verdict isn't overwritten)",
        steps: [
          'In the Tickets tab, under "Active", count the cards that show "no reply" at the bottom right. Include low and medium tickets and cards showing "● thread open" or "🛠 ENGINEER".',
          'Click "Unanswered" and confirm it lists exactly that many cards, the same tickets, each showing "no reply". A low or medium ticket appears here just like a high one.',
          'Confirm no card here shows "✅ answered", "💬 replied", "❔ answered, unverified" or "⚠️ possibly wrong answer".',
          'Click "Active": a card showing "💬 replied" (someone replied to the asker on Discord) is listed there but not under "Unanswered". Replying in Discord is SR-099.',
        ],
      },
      {
        id: "SR-099",
        label: "A Discord reply to a ticket, in its thread, in an /e-ticket thread or as a reply to its message in the channel, flips its card to \"💬 replied\" and takes it out of Unanswered",
        phase: "live",
        steps: [
          'On the dashboard, pick an Active ticket that shows "no reply" and no "● thread open". Sign in as a moderator ("🔑 Admin", then "Sign in with Discord"), open it and click "Open ticket thread in Discord".',
          'In Discord, open the thread (the bot posts "a member of the support team has picked this up"). Confirm the card still shows "no reply" and is still under "Unanswered": the bot’s own post doesn’t count.',
          'If the asker writes in the thread, confirm the card still shows "no reply". Then, from your own account (not the asker’s), write a reply in the thread.',
          'Within a few seconds, without reloading, confirm the card shows "💬 replied" and has left "Unanswered" (it is still under "Active").',
          'Pick another "no reply" ticket. In its channel in Discord, hover the asker’s question, click Reply (the curved arrow) and send a short reply from your own account, anything, even "looking". Within a few seconds the card shows "💬 replied" and leaves "Unanswered". A plain message in the channel without using Reply doesn’t do this (it counts only if the analyzer classifies it as an answer).',
          'In a channel, run /engineer as a member account, then from a staff account reply in the private thread it opens, and run /e-ticket there. Confirm the new 🛠 ticket appears showing "💬 replied", not "no reply", and is not under "Unanswered".',
          'Optional: restart the bot (Railway → bot → Restart) and check its logs for "[threads] backfill complete"; tickets already replied to stay "💬 replied".',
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
        steps: [SEED, 'Confirm a red banner under the header: "Possible incident: deploy — 3 people reported deploy problems within minutes".', 'Without the token, "Mark resolved" is greyed out.'],
      },
      {
        id: "SR-032",
        label: "Header stats match reality",
        phase: "dashboard",
        e2e: "none",
        e2eNote: "Values depend on wall-clock windows; not asserted yet.",
        steps: ['On desktop, read the header: "msgs / min", "mood (1h)", "open tickets", "flagged", "AI spend today".', "Confirm open tickets matches the Tickets tab count and flagged matches the FLAGGED count in Bad actors.", "Post a few messages and confirm msgs/min rises within ~10 seconds."],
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
        steps: ['Click "🔑 Admin", type any wrong value into "ADMIN_TOKEN", click "Save".', 'Confirm a red error toast appears and the help text still says "Unlocks ticket threads, timeouts, reply assist and the simulator…".'],
      },
      {
        id: "SR-013",
        label: "The right token unlocks actions and is remembered after a reload",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/admin.spec.ts",
        steps: [UNLOCK, 'Reload the page. Confirm the header button now reads "⚙ Admin" and "Mark resolved" / "Timeout 10m" are clickable.'],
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
        steps: ["Covered by the e2e test; check it against Discord with SR-089."],
      },
      {
        id: "SR-090",
        label: "Connect Linear: the link shows on the moderator, Disconnect removes it, and Create Linear issue refuses where Linear is off",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/linear-auth.spec.ts (Linear is off in e2e; the real OAuth and issue creation are SR-091)",
        steps: ["Covered by the e2e test; check against real Linear with SR-091."],
      },
      {
        id: "SR-086",
        label: "Previews keep Discord and Linear off unless LIVE_INTEGRATIONS overrides",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/preview.spec.ts (liveIntegrations across environment names; the real PR environment is SR-087)",
        steps: ["Covered by the e2e test; check a real PR environment with SR-087."],
      },
      {
        id: "SR-014",
        label: "Resolve moves a ticket to Closed",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/admin.spec.ts",
        steps: [UNLOCK, "In the Tickets tab, click any ticket.", 'Click "Resolve". Confirm the header line changes to "· resolved".', 'Close the panel; the ticket is gone from "Active" and listed under "Closed".'],
      },
      {
        id: "SR-015",
        label: "Dismiss suggestion",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/admin.spec.ts",
        steps: [UNLOCK, "Open a ticket whose status is suggested (no thread yet).", 'Click "Dismiss suggestion". Confirm "· dismissed".'],
      },
      {
        id: "SR-016",
        label: "Mark resolved clears the incident banner",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/admin.spec.ts",
        steps: [UNLOCK, 'On the red incident banner, click "Mark resolved". Confirm the banner disappears for every open dashboard.'],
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
        steps: ["Open https://web-production-53dfcafc.up.railway.app/#triage on a phone. Confirm it opens on the Tickets list."],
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
        steps: ['Find an urgent or high ticket created since Linear was enabled. Confirm "◆ RAI-n" in its row.', 'Open it: confirm a "◆ RAI-n in Linear ↗" link that opens the issue in the Linear app, with "in browser" next to it for linear.app (SR-101).'],
      },
      {
        id: "SR-025",
        label: "Done in Linear resolves the ticket live; reopening brings it back",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/linear.spec.ts (correctly signed simulated webhooks)",
        steps: ["Move a synced issue to Done in Linear.", 'Within a few seconds, without reloading, confirm the ticket leaves "Active" and appears under "Closed".', 'Move it back to In Progress; the ticket returns to "Active".'],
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
        id: "SR-097",
        label: "Changelog: one entry per PR, earlier days by day, every heading its own anchor",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/docs.spec.ts",
        steps: [
          'Click "📖" in the dashboard header, then "Changelog" in the left column. Confirm the entries at the top are headed "PR #18", "PR #17", "PR #14" and so on down to "PR #1", newest first, and each has a "Pull request #N" link that opens that PR on GitHub. There is no "PR #15" or "PR #16": those were merged into another PR\'s branch, and "PR #14" and "PR #17" describe them.',
          'Scroll below "PR #1": confirm the rest are daily entries headed "#0005" down to "#0001", each with its date (2026-12-01 to 2026-11-24).',
          'In the left column (or "On this page" on a narrow window), click the second "Fixes and improvements". Confirm the address ends "#fixes-and-improvements-1" and the page scrolls to the one under "#0004", not "#0005".',
          'Open the browser console (F12) and reload: confirm no "Encountered two children with the same key" warning.',
        ],
      },
      {
        id: "SR-103",
        label: "The hand-written journey is the first doc on /docs, and its links work",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/docs.spec.ts (first card, full width, page opens, every /docs link in it lands on a real heading)",
        steps: [
          "Open /docs. Confirm the first card, spanning the full width, is \"Sturt's Station: Building my interpretation of a Discord support ecosystem\".",
          "Click it. Confirm the page opens with the journey text, starting \"Okay I am writing this off the cuff\".",
          'Click a few links in it (for example "switching from websocket to SSE" and "Suggested talking points"). Confirm each lands on the named section of the right doc, and the PR links at the end open GitHub.',
        ],
      },
      {
        id: "SR-029",
        label: "Docs fit a phone screen",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/mobile.spec.ts",
        steps: ['On a phone, open /docs/streaming. Confirm no sideways scrolling of the page; the diagram scrolls inside its box; "On this page" opens the section list.'],
      },
    ],
  },
  {
    key: "devtools",
    title: "Dev tools",
    items: [
      {
        id: "SR-064",
        label: "QA checklist: marks persist, filters work (including Untested), Clear all resets",
        phase: "dashboard",
        e2e: "covered",
        e2eNote: "e2e/checklist.spec.ts",
        detail: "Available in `vite dev`, and in a build only with VITE_DEV_TOOLS=true; otherwise /dev/checklist shows Not found.",
        steps: [
          "Open /dev/checklist (or /checklist).",
          "On any item, click ✓, then ✕ and ! on another. Confirm the counters under the title update.",
          "Reload: the marks are still there.",
          'Set the phase filter to "Live systems": only items tagged LIVE remain. Type "linear" in "Filter items…": only Linear items remain.',
          'Clear the search and set "Result" to "Untested": only items with no ✓, ✕ or ! remain. Set it to "Failed": only the ✕ items remain.',
          'Click "Clear all" and confirm: every mark is gone.',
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
        id: "SR-096",
        label: "With the bot running, ticket threads reach the drawer: new messages within 10 seconds, and older threads backfilled",
        phase: "live",
        detail: "Needs the bot redeployed with this change and the parent channel watched. Thread messages are never analyzed, so nothing here uses LLM budget.",
        steps: [
          "After merging, open `railway logs --service bot`. If the bot started before the api's deploy ran migration 0012 (which adds messages.parent_channel_id), it logs \"[bot] waiting for migration 0012_thread_messages\" and then \"[bot] migration 0012_thread_messages is in, starting\" once the api is up; either way it logs in after that. Confirm there's no 'column \"parent_channel_id\" does not exist' error, and that messages posted during the deploy show in the feed (the boot backfill).",
          'Signed in, open a ticket and click "Open ticket thread in Discord" (SR-033). As soon as "✓ Thread open in Discord ↗" shows, confirm the drawer\'s Thread section shows the bot\'s greeting ("BOT") within about 10 seconds (or click "Refresh"): the bot read the thread when the ticket got it.',
          "Reply in the thread in Discord as yourself and as a persona: each reply appears in the Thread section within about 10 seconds. Edit one: it shows (edited). Delete one: it shows \"message deleted\".",
          'Sign out (or open the dashboard in a private window): the same ticket\'s Thread section says "Sign in to read the thread…" and shows none of the replies.',
          'Confirm none of those replies appear in the channel\'s feed, and that the header\'s "msgs / min" doesn\'t count them.',
          'Pick a ticket whose thread was opened before this change (or post in a ticket thread while the bot is redeploying). After the deploy, check the bot logs for "[threads] backfill complete: N ticket threads, M new messages" and confirm the drawer shows that thread\'s history.',
          'Run /engineer, then /e-ticket in its thread (SR-083): the 🛠 ticket\'s drawer shows the private thread\'s conversation under "Thread".',
          'On a computer with the Discord app installed, click "✓ Thread open in Discord ↗" (and, on a 🛠 ticket, "Open the conversation ↗"): the Discord app comes to the front with that thread open, not a browser tab. Without the app, the "in browser" links (in the Thread heading, and next to "Open the conversation ↗") open it on discord.com. On a phone with the app, the same links open the app (every app link, Linear included: SR-102).',
          'Confirm the header\'s "AI spend today" didn\'t move while you posted in the thread, and the thread replies carry no labels anywhere on the dashboard.',
        ],
      },
      {
        id: "SR-102",
        label: "Discord and Linear links really open the apps on a computer and a phone, and the thread button opens Discord by itself",
        phase: "live",
        detail:
          "Custom schemes (discord://, linear://) can't be followed in e2e (SR-101 checks the hrefs). Browsers only let a page open an app shortly after a click, so if the bot takes more than a few seconds to make the thread the app may not open by itself; the \"✓ Thread open in Discord ↗\" link is there for that.",
        steps: [
          OPEN,
          UNLOCK,
          'On a computer with the Discord app installed and signed in, open a ticket without a thread and click "Open ticket thread in Discord". Within a few seconds the browser asks to open Discord (allow it, ticking "Always allow" if offered) and the Discord app comes to the front on the new "🎫 #N …" thread. Note whether it opened by itself or needed a click on "✓ Thread open in Discord ↗".',
          'Click "✓ Thread open in Discord ↗" on a ticket that already has a thread: the Discord app opens on that thread, not a browser tab. Click the "in browser" next to it: the same thread opens on discord.com in a new tab.',
          'With the Linear desktop app installed, click "◆ RAI-n in Linear ↗": the Linear app opens on that issue. Click its "in browser": the issue opens on linear.app.',
          'On a computer without the Discord app (or after declining "Open Discord?"), click "✓ Thread open in Discord ↗": nothing breaks and the dashboard stays put; "in browser" opens the thread on discord.com.',
          'On an iPhone with Discord and Linear installed, open the dashboard in Safari and open a ticket: tap "✓ Thread open in Discord ↗" and "◆ RAI-n in Linear ↗". Each opens its app on the thread or issue. Repeat in Chrome on Android.',
          'On a phone without the Linear app, tap "◆ RAI-n in Linear ↗": the issue opens on linear.app in a new tab, with no "address is invalid" error.',
          'A second moderator, signed in with "Sign in with Discord" and not in the thread (best on a private /ticket thread, SR-080), clicks "✓ Thread open in Discord ↗": Discord opens on the thread and within a few seconds they are in it and can read it. The "Audit" tab shows "Join thread for ticket #N", done, "added <their name> to the thread".',
          'The same moderator clicks the badge again: the thread opens and the "Audit" tab gets no new row (they were already in it). `railway logs --service bot` shows "join_thread: nothing to do".',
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
          "Locally, set DAILY_LLM_BUDGET_USD=0.001 and run the bot and API.",
          'Post messages: confirm they still stream and get rule-based labels only (the "⚡ rules" marker), never AI ones.',
          'Click "✨ Suggest talking points": confirm an error about the daily budget.',
        ],
      },
    ],
  },
];
