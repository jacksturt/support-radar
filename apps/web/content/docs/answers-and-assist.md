---
title: Answers and reply assist
summary: Checking community answers so confidently wrong advice gets corrected, the Unanswered filter, and reply assist — AI that helps a human write a better reply and is never allowed to send one.
order: 30
---

## Design summary

Communities answer most questions before support sees them. That's good until someone confidently answers wrong: the asker thanks them, stops waiting, and commits their database password. Sturt's Station therefore **tickets every question**, **links community answers to those tickets**, has **Claude Sonnet grade each answer**, and moves a possibly-wrong verdict to the **top of its priority level**; a scam aimed at the asker ranks as high priority. When a support engineer then replies, **reply assist** gives them talking points and polishes *their own* draft; it never drafts the reply, and there is no send button.

```sequence
participants: an=Analyzer tx | db=Postgres | chk=Answer checker | s=Claude Sonnet | ui=Dashboard
note an: message classified intent = answer
an -> db: linkAnswer: reply-to → mention → same channel within 15 min
an -> db: insert ticket_replies (verdict pending) · emit ticket.changed
note an..db: COMMIT (author lock released)
chk -> db: load asker's messages up to the answer + ticket summary
chk -> s: question + answer (escaped) + Railway primer
s --> chk: correct | partial | incorrect | unsure + one-line reason
chk -> db: verdict · tickets.answer_state · emit ticket.changed
db --> ui: ticket.changed (via NOTIFY → API → SSE): verdict chip; a wrong answer moves the ticket to the top of its priority
```

## 1. Linking an answer to a ticket

[[apps/bot/src/answers.ts#export async function linkAnswer|linkAnswer()]] runs inside the analysis transaction for any message classified as `answer`. It looks for an **open ticket by someone else in the same channel**, trying three signals in order of confidence:

1. The message is a **Discord reply** to one of the ticket's messages.
2. It **mentions** the ticket's author.
3. It lands within [[apps/bot/src/answers.ts#const LOOSE_ANSWER_WINDOW_MS|15 minutes]] of the most recently updated open ticket in the channel.

A hit inserts a `ticket_replies` row with verdict `pending` and returns its id. The check itself is a slower Sonnet call, so the analyzer runs it **after commit** ([[apps/bot/src/analyzer.ts#if (replyId) void checkLinkedAnswer|after persist]]) to avoid holding the author's advisory lock during a network call.

## 2. Grading the answer

[[apps/bot/src/answers.ts#export async function checkLinkedAnswer|checkLinkedAnswer()]] rebuilds "the question" as the asker's messages on the ticket *up to the answer*, plus the ticket summary, and calls [[apps/bot/src/answers.ts#export async function verifyAnswer|verifyAnswer()]]. That function is pure and shared with the eval.

- **Model:** `MODELS.smart` (Sonnet 5.5) with server-side refusal fallbacks. Volume is low (only linked answers) and accuracy matters more than cost.
- **Four verdicts** ([[apps/bot/src/answers.ts#export const VerdictSchema|VerdictSchema]]). `unsure` is a first-class answer so the model isn't pushed to guess about features it doesn't know.
- **Unsafe counts as incorrect.** "Commit the public URL" works, but leaks credentials.
- **A Railway primer** in the [[apps/bot/src/answers.ts#const SYSTEM =|system prompt]] covers what comes up most: reference variables, `*.railway.internal` private networking, `PORT`, healthchecks, rollbacks, the status page.

The verdict maps to the ticket's `answer_state` ([[apps/bot/src/answers.ts#const STATE: Record<string, string>|STATE]]): correct → `answered`, partial or unsure → `unverified`, incorrect → `wrong_answer`. **The latest checked answer decides**, so a correct follow-up clears an earlier wrong one. If the budget is exhausted the reply is marked `unsure` with an explanation instead of failing silently.

## 3. What a wrong answer changes

| Surface | Effect |
|---|---|
| Ticket list | Moves to the top **of its priority level**, with "⚠ possibly wrong answer" ([[apps/web/src/components/Panels.tsx#// 1. Priority first, so an urgent outage|sort]]). A low how-to with a bad reply stays below urgent and high tickets: a wrong answer is worth correcting soon, not worth burying an outage for. |
| Unanswered filter | Not listed: it already has an answer, so it isn't "no reply". The ⚠️ on its card under Active is where it surfaces |
| Ticket drawer | Each community answer with its verdict chip and explanation |
| Reply assist | One talking point must address the wrong answer, kindly |

### Scams aimed at the asker

A scammer's reply ("DM me your token and I'll fix it") isn't classified as an answer, so it never gets a verdict. It's caught separately: when a ticket is loaded, [[apps/api/src/hydrate.ts#scamTargeted: sql<boolean>|scamTargeted]] is true if a message labeled Scammer, from someone else in the same channel, replies to one of the asker's messages or mentions them **during that ticket's conversation** (from when it opened until 2 hours after its last activity). The window matters: Discord replies count as mentions, so without it one scam reply would flag every ticket that person ever had in the channel, including ones opened later. Those tickets show "🚨 SCAM", get a banner in the drawer listing the scam messages themselves (who posted, when, why; the name opens their profile; [[apps/api/src/hydrate.ts#export async function scamMessagesFor|scamMessagesFor]] uses the same condition as the badge), and **rank as at least high priority (P1)**: someone being worked by a scammer is harm in progress, unlike bad advice, so a low how-to with a scam reply jumps to the top of the high group. It still sorts below urgent (P0) tickets: a production outage affects everyone at once.

## 4. The Unanswered filter

"Unanswered" is a filter in the Tickets tab, next to Active and Closed ([[apps/web/src/components/Panels.tsx#const TICKET_FILTERS|TICKET_FILTERS]]). It lists every Active ticket whose card shows "no reply", whatever its priority or kind and whether or not a thread is open, in the same order as Active. The card's tag and the filter decide through one predicate, [[apps/web/src/components/Panels.tsx#export const showsNoReply|showsNoReply]], so they can't disagree. A ticket leaves it when a message classified as an answer is linked to it (a reply, a mention of the asker, or soon after in the channel) and checked, whatever the verdict, so a wrong answer surfaces through its ⚠️ card instead. Anything Discord treats as a reply also takes it out, from a person other than the asker and not a bot ([[apps/bot/src/answers.ts#export async function markReplies|markReplies()]]): a message in the ticket's Discord thread, or a message in any channel that uses Discord's Reply on one of the ticket's messages (even one since deleted). The card shows "💬 replied" and the ticket leaves Unanswered the moment the bot stores the message, before any analysis, with no Claude call. Opening a thread alone doesn't: the bot's greeting isn't a reply. A 🛠 `/e-ticket` ticket arrives already "💬 replied" when the engineer has written in the thread. If the reply is also classified as an answer, it's checked as below and the verdict replaces "💬 replied". Until 2026-12-03 the filter also dropped threaded tickets, so it showed fewer tickets than the cards said "no reply". It used to be a separate tab with its own message-level heuristic (replies, mentions or answers within 15 minutes), which disagreed with the ticket tags and showed nothing while tickets said "no reply". See [Decisions](/docs/decisions#unanswered-is-a-ticket-filter).

## 5. Reply assist

Reply assist exists because of a deliberate product position: canned, auto-generated replies are what people hate most about support. The AI is allowed to speed up *understanding* and *polish*; a human decides what's true and what gets said.

| Step | Code | Detail |
|---|---|---|
| Talking points | [[apps/api/src/assist.ts#export async function suggestPoints|suggestPoints()]] | 3–5 bullets typed `ask` / `check` / `confirm` / `tone` ([[apps/api/src/assist.ts#export const PointsSchema|PointsSchema]]), each under 20 words. No drafted sentences. Fed the ticket, ~30 surrounding channel messages ([[apps/api/src/assist.ts#async function conversation(ticket|conversation()]]) and the checked community answers. |
| Human writes | [[apps/web/src/components/ReplyAssist.tsx#placeholder="Write your reply in your own words…"|ReplyAssist.tsx]] | The text box starts empty and is never pre-filled. |
| Freshen up | [[apps/api/src/assist.ts#export async function freshen|freshen()]] | Edits *their* draft for clarity and warmth. The [[apps/api/src/assist.ts#const FRESHEN_SYSTEM|prompt]] forbids new facts, links, promises, unrequested apologies, sign-offs and boilerplate. Changes are shown as a word diff to accept or reject. |
| Copy-only | [[apps/web/src/components/ReplyAssist.tsx#await navigator.clipboard.writeText(draft)|clipboard]] | No send button. A person posts the reply, so a person owns it. |

Every request is logged to `reply_assists` for auditing; the message that was finally sent is not, because Sturt's Station never sees it.

## 6. Helpers

Checked answers have a positive use too: recognising the members who keep getting them right. [[apps/api/src/hydrate.ts#export async function helpers|helpers()]] sums each person's verdicts in the last 90 days (correct +1, partial +½, incorrect −1, unsure 0), each halving every 14 days, so the score reflects recent, sustained help and one wrong answer costs as much as one right answer earns. At [[packages/shared/src/taxonomy.ts#export const HELPER_THRESHOLD|2.5]] with at least 3 correct, the Helpers tab marks them "⭐ SUGGESTED HELPER".

**A moderator decides.** "⭐ Grant Helper role" queues a `grant_role` moderator action; the bot creates a "Helper" role the first time and adds it ([[apps/bot/src/mod-actions.ts#async function grantRole|grantRole()]]). Nothing is granted automatically: the checker can be wrong, and a badge handed out by a model would mean less. It's the same rule as moderation: Sturt's Station suggests, people act.

## When to change this

- **Helpers:** store the score with a ledger (like risk) once checked answers reach thousands a day or moderators want history; tune the threshold if the role goes to the wrong people. [More](/docs/decisions#helpers-computed-on-read)
- **Answer checking:** ground it in retrieved Railway docs once a docs index exists; a Haiku first pass if volume grows. [More](/docs/decisions#answer-checking)
- **Unanswered filter:** add a waiting-time sort or first-response timer if moderators ask who has waited longest. [More](/docs/decisions#unanswered-is-a-ticket-filter)
- **Ticket scope:** links first, tickets only when they didn't help, once the bot can point to docs and threads. [More](/docs/decisions#ticket-scope)
- **Reply assist:** never sends AI-written text. What can change is relaying a human's reply from the dashboard. [More](/docs/decisions#replies-stay-human)

## Known limits

- **The checker knows what the model knows about Railway.** New or obscure features can be misjudged, which is why `unsure` exists and nothing is ever hidden or removed automatically.
- **Linking is heuristic.** An answer to a different question nearby can attach to the wrong ticket (signal 3 is the weakest).
- **Unanswered follows answer linking.** A ticket leaves the filter when a message classified as an answer is linked to it (a reply, a mention of the asker, or soon after in the channel), when anyone but the asker replies on Discord (in its thread, or with Discord's Reply on its message), or when it's resolved or dismissed. A plain channel message without Reply leaves it tagged "no reply" unless it's classified as an answer, and any human reply counts, even "looking into it".
