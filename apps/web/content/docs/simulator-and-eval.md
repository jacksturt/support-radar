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
| `founder` | Dana, frustrated founder with a 502ing prod deploy | Escalates across a scenario |
| `newcomer` | Sam, first-time user | Beginner questions, thanks people |
| `poweruser` | Priya, helpful expert | Correct answers, warns about scams |
| `featurefan` | Alex, happy customer | Feature requests; also the scripted wrong answer |
| `scammer` | "Railway Support" | **Fully scripted** |
| `spammer` | Moonbag | Crypto pump floods |
| `troll` | xX_grief_Xx | Insults (mild, hand-written fallbacks) |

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

`npm run eval` ([[apps/bot/eval/run.ts]]) needs only `ANTHROPIC_API_KEY`: it calls [[apps/bot/src/classify.ts#export async function classify|classify()]] and [[apps/bot/src/answers.ts#export async function verifyAnswer|verifyAnswer()]] with `track: false`, which skips the database budget check and usage log. Costs about $0.03.

| Set | Size | Covers |
|---|---|---|
| Classifier fixtures ([[apps/bot/eval/fixtures.ts]]) | 41 | Each label, angry-but-legitimate customers, swearing at the product, sarcasm, prompt injection and tag breakout, victims reporting scams, false-positive traps |
| Answer pairs ([[apps/bot/eval/answers.ts]]) | 8 | Right answers, wrong answers, and unsafe-but-working answers such as committing a database password |

Thresholds ([[apps/bot/eval/run.ts#const THRESHOLDS|THRESHOLDS]]): label micro-F1 ≥ 75%, intent ≥ 80%, ticket ≥ 85%, **every** wrong answer caught, ≥ 75% of right answers passed. The script prints per-label precision and recall and exits non-zero on a miss.

### History

| Prompt | Label F1 | Intent | Tickets | What changed |
|---|---|---|---|---|
| v1 | 83% | 97% | 100% | "Be conservative with violent labels" under-flagged a real threat; labels stacked |
| v2 | 95% | 100% | 97% | Direct threats count as violent; most specific label only |
| v3 | 87–92% | 98% | 98–100% | Security reports always ticketed; labels describe the author's own behavior (stops victims being labeled) |

The remaining misses are deliberate over-labels (a crypto pump also called Scammer) and one basic how-to that misses its ticket about one run in three. Output isn't fully deterministic, so v3 is reported as a range.
