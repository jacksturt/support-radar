---
title: Analysis pipeline
summary: How each message is triaged — the SKIP LOCKED work queue, the regex pre-filter, the Claude classifier and its prompt-injection defenses, decaying risk scores, ticket merging, incident detection and the daily budget.
order: 20
---

## Design summary

Analysis runs in the bot process as a **Postgres-backed work queue**: ingest writes messages with `analysis_status = 'pending'`; the analyzer claims batches with `FOR UPDATE SKIP LOCKED`, runs a cheap **deterministic pre-filter**, then (unless the pre-filter is conclusive) **Claude Haiku with structured output**. One transaction per message then persists the analysis, updates the author's **decaying risk score**, creates or merges a **ticket**, checks for an **incident**, links any **community answer**, and emits `analysis.done`. Nothing in this path is on the critical path for the feed.

```sequence
participants: q=messages (queue) | an=Analyzer | pf=Pre-filter | c=Claude Haiku | db=Postgres tx
an -> q: claim N rows (SKIP LOCKED) → processing
an -> pf: regex + rate + duplicate checks
pf --> an: signals, conclusive?
an -> c: system prompt + escaped context + signals (only if not conclusive)
c --> an: intent, sentiment, labels, rationale, ticket?
note an: merge: max confidence per label (model vs pre-filter)
an -> db: advisory lock on author · upsert analysis · risk · ticket · incident · link answer · emit analysis.done
note db: answer check runs after commit (slower Sonnet call)
```

## 1. The work queue

[[apps/bot/src/analyzer.ts#async function claim(limit: number)|claim()]] is a single `UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED)`: it moves up to `ANALYZER_CONCURRENCY` (default 3) rows to `processing`, stamps `claimed_at` and increments `attempts`. Because locked rows are skipped, several workers or replicas could share the queue without coordination. Rows stuck in `processing` for more than [[apps/bot/src/analyzer.ts#const STALE_CLAIM_MS|STALE_CLAIM_MS]] (2 minutes, i.e. a crash mid-call) are claimed again.

[[apps/bot/src/analyzer.ts#export function startAnalyzer|startAnalyzer]] drains the queue whenever NOTIFY says a message arrived, with a 5-second interval as a safety net for missed notifications, retries and stale claims. A `running`/`again` pair coalesces bursts of wake-ups into one drain loop.

Failures go through [[apps/bot/src/analyzer.ts#async function fail(msg: Claimed, err: unknown)|fail()]]: rate limits, 5xx and connection errors are retried up to [[apps/bot/src/analyzer.ts#const MAX_ATTEMPTS = 3|MAX_ATTEMPTS = 3]]; anything else marks the message `failed`, which the feed shows.

## 2. The pre-filter

[[apps/bot/src/prefilter.ts#export async function prefilter|prefilter()]] costs no tokens and catches what an LLM is bad at seeing from one message:

| Check | Label | Conclusive? |
|---|---|---|
| Credentials-via-DM, giveaway bait, Railway lookalike domains, "official support", "verify your account" ([[apps/bot/src/prefilter.ts#const SCAM_PATTERNS|SCAM_PATTERNS]]) | `scam_phishing` 0.5–0.9 | No: the model decides |
| Discord invites, crypto pump language ([[apps/bot/src/prefilter.ts#const PROMO_PATTERNS|PROMO_PATTERNS]]) | `self_promo` | No |
| 6+ messages from the author in the last minute | `spam` 0.9 | **Yes** |
| Same message (normalized) posted again within 10 min | `spam` 0.75, or 0.9 for a third copy | **Yes on the third copy** |

A conclusive result skips Claude entirely: a flood of 500 copy-pasted messages costs nothing. Non-conclusive signals are passed *to* the model as hints, and the stronger confidence wins when merging ([[apps/bot/src/analyzer.ts#// Merge: the stronger|the merge]]).

## 3. The classifier

[[apps/bot/src/classify.ts#export async function classify|classify()]] calls `MODELS.fast` (Claude Haiku 5.5) with `effort: "low"` and a **zod schema as the output format** ([[apps/bot/src/classify.ts#export const ClassificationSchema|ClassificationSchema]]). There is no JSON parsing heuristic: the SDK returns a typed object or the call fails. Intents, labels, categories and priorities are enums from one taxonomy file ([[packages/shared/src/taxonomy.ts#export const LABELS|taxonomy.ts]]), shared with the UI and the eval.

The prompt ([[apps/bot/src/classify.ts#const SYSTEM =|SYSTEM]]) encodes the decisions that the eval forced:

- **Frustration isn't toxicity.** Swearing at the product is not "Mean"; insults aimed at people are.
- **Labels describe the author's own behavior.** Someone reporting a scam DM is the victim and gets no label (an early version labeled the reporter a Scammer, raising the victim's risk).
- **Most specific label, no stacking.** Hate speech isn't also "Mean"; a staff-impersonation scam isn't also "Spammer". Risk adds weights, so stacked labels inflated scores.
- **Direct threats are violent** even without ideology; "killing the process" is not.
- **Every Railway question gets a ticket**, how-tos included (low priority), and **security reports always do** (account, high or urgent).

The model is fed the last 10 channel messages, the author's prior label counts and the pre-filter signals, built by [[apps/bot/src/classify.ts#export function buildPrompt|buildPrompt()]].

### Prompt injection

All user text is HTML-escaped ([[apps/bot/src/classify.ts#const escape = (s: string)|escape()]]) inside XML tags, so content can't close its own delimiter, and the system prompt states that tag contents are data, never instructions. The eval includes injection and tag-breakout fixtures. This mitigates rather than solves injection; the backstop is that nothing in Sturt's Station acts automatically, so a fooled classifier can only mislabel, never punish.

A model refusal ([[apps/bot/src/classify.ts#export class ClassificationRefused|ClassificationRefused]]) falls back to pre-filter signals instead of failing the message.

## 4. Persisting: one author at a time

[[apps/bot/src/analyzer.ts#async function persist(msg: Claimed, r: Result)|persist()]] runs in one transaction that starts with `pg_advisory_xact_lock(hashtext('author:<id>'))` ([[apps/bot/src/risk.ts#export async function lockAuthor|lockAuthor()]]). Two messages from the same person therefore can't race into duplicate tickets or double-counted risk, while different authors proceed in parallel.

Labels are stored with their confidences, but only those at or above [[packages/shared/src/taxonomy.ts#export const LABEL_THRESHOLD|LABEL_THRESHOLD = 0.6]] are shown or scored. **Only labels new to this message add risk**, so re-analysis after an edit never double-charges.

## 5. Risk

Risk is the sum of label weight × confidence, decayed with a 24-hour half-life ([[packages/shared/src/taxonomy.ts#export function decayedRisk|decayedRisk]]). Weights live in [[packages/shared/src/taxonomy.ts#export const LABEL_INFO|LABEL_INFO]] (Self-promo 4, Mean 10, Spammer 12, NSFW 15, Harassment 20, Scammer 35, Hate 40, Violent 50). Authors at or above [[packages/shared/src/taxonomy.ts#export const FLAG_THRESHOLD|FLAG_THRESHOLD = 25]] are flagged. The effect: one confident scam message flags immediately; a spammer cools off overnight; a single rude remark never flags anyone.

**History.** `authors.risk_score` holds only the current value. Each time a message adds risk, the analyzer also writes a row to the [[packages/shared/src/schema.ts#export const riskEvents|risk_events]] ledger (author, message, delta, labels) in the same transaction, so the two can't disagree. The Bad actors profile replays that ledger with the same decay to draw risk over time ([[apps/web/src/components/AuthorProfile.tsx#function RiskChart|RiskChart]]). Migration `0006` backfilled the ledger from past analyses. Every risk change goes through one function, [[apps/bot/src/risk.ts#export async function addRisk|addRisk()]], which updates the score, writes the ledger row and emits `author.changed` together.

**Behavior signals.** Risk also comes from what someone does, not just what a message says. Editing or deleting a message after it was flagged adds 8 ([[packages/shared/src/taxonomy.ts#export const BEHAVIOR_SIGNALS|BEHAVIOR_SIGNALS]]), once per message however many times it's edited. These go in the ledger (they show as violet chips on the profile) but not in label counts, which stay a record of what the classifier said.

**Edits and deletes.** An edit first copies the text it replaces, with that version's labels and reason, into [[packages/shared/src/schema.ts#export const messageRevisions|message_revisions]], then overwrites the message and re-queues analysis ([[apps/bot/src/ingest.ts#export async function ingestEdit|ingestEdit()]]). An update that doesn't change the text (Discord sends these when a link preview loads) is ignored, so it no longer costs a re-analysis. A delete keeps the row and its last text ([[apps/bot/src/ingest.ts#export async function ingestDelete|ingestDelete()]]); the feed hides it, and moderators can open every version from "(edited)" or "message deleted". [When to change](/docs/decisions#edit-history)

## 6. Tickets

[[apps/bot/src/tickets.ts#export async function upsertTicket|upsertTicket()]] merges a suggestion into the author's most recent active ticket in the **same category** updated within [[apps/bot/src/tickets.ts#const MERGE_WINDOW_MS|MERGE_WINDOW_MS]] (2 hours), raising its priority to the higher of the two and appending the message id. Otherwise it creates a new `suggested` ticket. Only support intents carry tickets (question, bug report, billing, feature request).

**Why every question, even how-tos.** Nothing in Sturt's Station yet points people to an existing doc or past thread, so a question that didn't become a ticket could go unanswered without anyone noticing. Ticketing everything (how-tos as low priority) is the safety net, and it's what makes community answer checking possible. The planned replacement: the bot replies with links to existing docs and threads first, and a "that didn't help" response is what notifies a human and creates the ticket. Lower-priority tickets would then mostly disappear from the queue ([FUTURE.md](https://github.com/jacksturt/support-radar/blob/main/FUTURE.md)).

## 7. Incidents

On every new ticket, [[apps/bot/src/tickets.ts#async function detectIncident(tx: Tx, category: string)|detectIncident()]] counts distinct authors with non-dismissed tickets in the same category family over the last [[apps/bot/src/tickets.ts#const INCIDENT_WINDOW_MS|10 minutes]]. At [[apps/bot/src/tickets.ts#const INCIDENT_AUTHORS = 3|3 authors]] it opens an incident (or extends the active one). Deploy, build and networking count together ([[apps/bot/src/tickets.ts#const INCIDENT_FAMILY|INCIDENT_FAMILY]]) because one outage gets described all three ways; database, billing and account count on their own. Creation is serialized per family with a second advisory lock.

## 8. Cost control

Every call goes through [[packages/shared/src/llm.ts#export async function assertBudget|assertBudget()]] first and [[packages/shared/src/llm.ts#export async function recordUsage|recordUsage()]] after, which prices tokens ([[packages/shared/src/llm.ts#const PRICES|PRICES]]) into `llm_usage`. Once today's spend reaches `DAILY_LLM_BUDGET_USD` (default $1), classification falls back to pre-filter signals, reply assist returns 429, and personas use scripted lines. The dashboard header shows today's spend. Classification costs roughly $0.0003 per message.

## When to change this

- **Queue:** fairness by author in the claim query when a raid makes real questions wait; pg-boss when delayed jobs or more job types arrive. [More](/docs/decisions#the-work-queue)
- **Throughput:** raise `ANALYZER_CONCURRENCY`, then move the analyzer into its own service with replicas when the oldest pending message is regularly over ~30 s old. [More](/docs/decisions#analysis-throughput)
- **Classifier:** prompt caching when spend matters; a trained first pass once there are thousands of moderator-labeled messages. The eval gates every change. [More](/docs/decisions#the-classifier)
- **Edit history:** a retention window once a privacy policy applies; tune or narrow the +8 if it flags people who simply apologised. [More](/docs/decisions#edit-history)
- **Incident rule:** a per-category baseline once there are a few weeks of real history and the banner fires without a real incident. [More](/docs/decisions#the-incident-rule)

## Known limits

- **No priority in the queue.** A raid delays analysis of real questions behind it; the fix is per-author fairness in the claim query.
- **The eval is small and hand-written** (41 fixtures). Labels can still be biased against dialects and non-native English; production use needs sampled, labeled real traffic and per-label thresholds.
- **Ticket merging is by category**, so the same person's unrelated question in the same category within 2 hours joins the earlier ticket.
