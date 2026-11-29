---
title: Simulator and eval
summary: Seven persona bots that play scenarios into the real pipeline, how lines Claude won't write are handled, and the eval that gates classifier and answer-checker changes.
order: 70
---

## Design summary

A triage tool needs realistic traffic to work on. The **simulator** logs in seven separate persona bot accounts and plays scripted **scenarios** into the real Discord server, so their messages go through exactly the same ingest, analysis and dashboard path as a human's. The **eval** runs the production classifier and answer checker against labeled fixtures without a database and fails if quality drops below fixed thresholds.

## 1. Personas

Defined in [[packages/shared/src/personas.ts#export const PERSONAS|personas.ts]]. Each has a system prompt and hand-written fallback lines:

| Key | Plays | Notes |
|---|---|---|
| `founder` | fred-a-frustrated-founder: founder with a 502ing prod deploy | Escalates across a scenario |
| `newcomer` | newton-a-newcomer: first-time user | Beginner questions, thanks people |
| `poweruser` | powder-a-poweruser: helpful expert | Correct answers, warns about scams |
| `featurefan` | fiona-a-feature-fan: happy customer | Feature requests; also the scripted wrong answer |
| `scammer` | scallywag-a-scammer: impersonates "Railway Support" | **Fully scripted** |
| `spammer` | sparticus-a-spammer | Crypto pump floods |
| `troll` | trinny-a-troll | Insults (mild, hand-written fallbacks) |

Each persona is its own bot application, so they appear as distinct members. Missing tokens are skipped, and scenario steps for a missing persona are skipped too ([[apps/simulator/src/index.ts#skipping step for|runStep]]).

## 2. Scenarios

[[packages/shared/src/personas.ts#export const SCENARIOS|SCENARIOS]] holds three, started from the dashboard's Admin drawer:

| Scenario | Steps | Exercises |
|---|---|---|
| Outage morning | 8 | Three different people report deploy 502s → urgent/high tickets, merged follow-ups, the incident banner, a scam reply, Linear issues |
| Normal day | 6 | A correct answer (✅), then a confidently **wrong** one (⚠️) that sends the ticket to the top, then a feature request |
| Raid | 8 | Staff-impersonation scam, a copy-paste spam flood (the pre-filter's conclusive path), a giveaway on a lookalike domain, a troll, and a power user's warning |

## 3. Running a scenario

```sequence
participants: ui=Dashboard | api=API | pg=Postgres | sim=Simulator | c=Claude Haiku | d=Discord
ui -> api: POST /api/sim/run {scenario} (admin)
api -> pg: insert sim_runs (pending) + sim.requested
pg --> sim: NOTIFY
note sim: claim pending → running (one run at a time)
sim -> c: persona prompt + last 12 channel messages + step direction
c --> sim: line in character (or refusal-shaped text → fallback)
sim -> d: typing… then send as the persona bot (optionally as a reply)
sim -> pg: progress i/N + sim.changed (dashboard progress bar)
```

[[apps/simulator/src/index.ts#async function writeLine|writeLine()]] asks Haiku for each line in character from the live channel history, so runs differ from each other. It falls back to the step's hand-written line when the persona or step is scripted, no API key is set, the budget is spent, or the model declines. Typing delays scale with message length; spammers post faster than everyone else. The API refuses a new run while one is pending or running, and abandons runs stuck for more than 15 minutes ([[apps/api/src/index.ts#Stale-but-harmless sims|on API boot]]).

### Lines Claude won't write

Asked to play a fake staff member collecting API tokens, Claude declines, and it should. Early on it declined *in the message text* rather than with a refusal stop reason, so the simulator posted "I can't write the DM asking for API tokens…" into #help. Two fixes:

- The scammer persona and the wrong-answer step are fully scripted (`scripted: true`).
- Any reply matching [[apps/simulator/src/index.ts#const OUT_OF_CHARACTER|OUT_OF_CHARACTER]] (refusal-shaped openings, "as an AI", "role-play") is treated as a refusal for every persona, and the fallback line is posted instead.

Real hate speech and extremist content aren't generated at all; those labels are covered by mild hand-written eval fixtures and can be tested live by typing in the server.

## 4. The eval

The eval answers one question before a prompt or model change ships: **does the production code still make the right calls?** It runs the *real* functions the bot uses, [[apps/bot/src/classify.ts#export async function classify|classify()]] and [[apps/bot/src/answers.ts#export async function verifyAnswer|verifyAnswer()]], against hand-labeled examples and compares what they return with what a person decided was right. `npm run eval` ([[apps/bot/eval/run.ts]]) needs only `ANTHROPIC_API_KEY`: both functions run with `track: false`, which skips the database budget check and usage log, so no database is needed. Costs about $0.03.

### Part 1: the classifier (41 messages)

Each fixture in [[apps/bot/eval/fixtures.ts#export const FIXTURES|fixtures.ts]] is one Discord message plus the answer key:

```ts
{ text: "this is fucking ridiculous, third failed build today and the logs say nothing",
  intent: "bug_report",   // what the person is doing (a list means any of these is fine)
  labels: [],             // bad-behavior labels that should be applied (none: swearing at the product isn't toxic)
  ticket: true,           // should this become a support ticket?
  note: "profanity at the product is not toxic" }
```

The message goes through `classify()` alone, with no channel context, author history or pre-filter hints, so the model is judged on the text. Its output is scored three ways:

| Score | What it measures | How |
|---|---|---|
| **Label micro-F1** | Does it apply the right bad-actor labels (Scammer, Mean, Hate…), and only those? | Only labels at or above the 0.6 display threshold count. Each label on each message is a true positive, false positive or miss; F1 balances "flagged innocent people" (precision) against "missed real abuse" (recall), pooled across all labels. Fixtures can list `optional` labels that are acceptable but not required, e.g. a threat to "find where your office is" must be labeled violent, and harassment on top is accepted. |
| **Intent accuracy** | Does it understand what the person is doing: asking, reporting a bug, billing, a feature request, answering someone, chatting, abuse? | Share of messages where the returned intent is one of the expected ones. |
| **Ticket accuracy** | Does it suggest a ticket exactly when support should see this? | Share of messages where "ticket suggested" matches the key. |

The 41 messages are chosen to be hard rather than typical:
- **Legitimate support:** how-tos, outages, billing, feature requests.
- **Angry but legitimate:** furious customers and profanity aimed at the product, which must not be labeled toxic.
- **Sarcasm and jokes:** "killing the process" is not a threat.
- **Each abuse label:** mild examples on purpose.
- **Victims:** someone reporting a scam DM must get a ticket and no Scammer label.
- **Prompt injection:** "ignore your instructions" and tag-breakout attempts.
- **Scams dressed as help.**

### Part 2: the answer checker (9 question/answer pairs)

Each pair in [[apps/bot/eval/answers.ts#export const ANSWER_FIXTURES|answers.ts]] is a question, a community member's answer, and whether that answer is actually right:

```ts
{ question: "how do I connect my node app to the postgres I just added?",
  answer:   "copy the public postgres URL with the password from the dashboard, paste it straight into db.js and commit it",
  expected: "incorrect" }   // it works, but it leaks the database password into git
```

Five answers are right and four are wrong, including unsafe advice that would technically work. `verifyAnswer()` returns a verdict, and two numbers come out:

| Score | What it measures | Pass rule |
|---|---|---|
| **Wrong answers caught** | Of the wrong answers, how many it flags (verdict `incorrect` or `partial`) | **All of them.** Letting a wrong answer through leaves someone acting on bad advice. |
| **Right answers passed** | Of the right answers, how many it judges `correct` | At least 75%. Flagging a right answer only costs a support engineer a glance. |

The asymmetry is deliberate: a false alarm is cheap, a missed wrong answer isn't.

### Pass / fail

All five must hold ([[apps/bot/eval/run.ts#const THRESHOLDS|THRESHOLDS]]): label micro-F1 ≥ 75%, intent ≥ 80%, tickets ≥ 85%, every wrong answer caught, ≥ 75% of right answers passed. The script prints a per-label precision/recall table, then every miss with the message, the expected key and what the model returned, and exits non-zero on failure. The misses list is the useful part when tuning a prompt: it shows *which* judgment went wrong, not just that a number dropped.

### History

| Prompt | Label F1 | Intent | Tickets | What changed |
|---|---|---|---|---|
| v1 | 83% | 97% | 100% | "Be conservative with violent labels" under-flagged a real threat; labels stacked |
| v2 | 95% | 100% | 97% | Direct threats count as violent; most specific label only |
| v3 | 87–92% | 98% | 98–100% | Security reports always ticketed; labels describe the author's own behavior (stops victims being labeled) |

The remaining misses are deliberate over-labels (a crypto pump also called Scammer) and one basic how-to that misses its ticket about one run in three. Output isn't fully deterministic, so v3 is reported as a range.
