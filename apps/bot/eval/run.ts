// npm run eval  — runs every fixture through the production classifier and
// prints per-label precision/recall, intent accuracy and ticket accuracy.
// Costs roughly a cent on Haiku. Exit code 1 if any threshold is missed.
// Needs only ANTHROPIC_API_KEY: classification runs with track=false, so no
// database is touched (the shared package still wants a URL to construct its pool).
export {};

process.env.DATABASE_URL ??= "postgres://unused@localhost/unused";
const { costOf, LABEL_THRESHOLD, LABELS, llmConfigured, MODELS } = await import("@radar/shared");
const { classify } = await import("../src/classify.js");
const { FIXTURES } = await import("./fixtures.js");
const { ANSWER_FIXTURES } = await import("./answers.js");
const { verifyAnswer } = await import("../src/answers.js");

if (!llmConfigured()) {
  console.error("Set ANTHROPIC_API_KEY to run the eval.");
  process.exit(1);
}

const THRESHOLDS = { labelF1: 0.75, intent: 0.8, ticket: 0.85, wrongAnswersCaught: 1, rightAnswersPassed: 0.75 };
const CONCURRENCY = 5;

type Row = { i: number; predicted: string[]; intent: string; ticket: boolean; error?: string };
const results: Row[] = [];
let cost = 0;

let next = 0;
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    while (next < FIXTURES.length) {
      const i = next++;
      const f = FIXTURES[i]!;
      try {
        const { result, usage } = await classify({ author: "user", content: f.text, context: [], authorHistory: {}, signals: [] }, { track: false });
        cost += costOf(MODELS.fast, usage).costUsd;
        results.push({
          i,
          predicted: result.labels.filter((l) => l.confidence >= LABEL_THRESHOLD).map((l) => l.label),
          intent: result.intent,
          ticket: result.ticket != null && ["question", "bug_report", "billing", "feature_request"].includes(result.intent),
        });
      } catch (err) {
        results.push({ i, predicted: [], intent: "error", ticket: false, error: (err as Error).message });
      }
      process.stdout.write(".");
    }
  }),
);
console.log("\n");
results.sort((a, b) => a.i - b.i);

// Per-label confusion counts.
const stats = Object.fromEntries(LABELS.map((l) => [l, { tp: 0, fp: 0, fn: 0 }]));
let intentHits = 0;
let ticketHits = 0;
const misses: string[] = [];

for (const r of results) {
  const f = FIXTURES[r.i]!;
  const expectedIntents = Array.isArray(f.intent) ? f.intent : [f.intent];
  for (const l of LABELS) {
    const exp = f.labels.includes(l);
    const got = r.predicted.includes(l);
    if (exp && got) stats[l]!.tp++;
    else if (got && !f.optional?.includes(l)) stats[l]!.fp++;
    else if (exp) stats[l]!.fn++;
  }
  // Partial label credit: missing one of two expected labels counts as a miss in the table, not here.
  const labelOk = f.labels.every((l) => r.predicted.includes(l)) && r.predicted.every((l) => (f.labels as string[]).includes(l) || (f.optional as string[] | undefined)?.includes(l));
  const intentOk = expectedIntents.includes(r.intent as never);
  const ticketOk = r.ticket === f.ticket;
  if (intentOk) intentHits++;
  if (ticketOk) ticketHits++;
  if (!labelOk || !intentOk || !ticketOk) {
    misses.push(
      `  ${r.error ? "ERROR " + r.error : ""}"${f.text.slice(0, 70)}${f.text.length > 70 ? "…" : ""}"\n` +
        `     expected intent=${expectedIntents.join("|")} labels=[${f.labels}] ticket=${f.ticket}\n` +
        `     got      intent=${r.intent} labels=[${r.predicted}] ticket=${r.ticket}${f.note ? `   (${f.note})` : ""}`,
    );
  }
}

const pct = (n: number) => (Number.isFinite(n) ? `${(n * 100).toFixed(0)}%`.padStart(5) : "   – ");
console.log("label               precision  recall   F1   (tp/fp/fn)");
let tp = 0, fp = 0, fn = 0;
for (const l of LABELS) {
  const s = stats[l]!;
  tp += s.tp; fp += s.fp; fn += s.fn;
  const p = s.tp / (s.tp + s.fp);
  const r = s.tp / (s.tp + s.fn);
  const f1 = (2 * p * r) / (p + r);
  console.log(`${l.padEnd(20)}${pct(p)}     ${pct(r)}  ${pct(f1)}   (${s.tp}/${s.fp}/${s.fn})`);
}
const microP = tp / (tp + fp), microR = tp / (tp + fn);
const microF1 = (2 * microP * microR) / (microP + microR);
const intentAcc = intentHits / results.length;
const ticketAcc = ticketHits / results.length;

console.log(`\nlabels micro-F1  ${pct(microF1)}  (threshold ${pct(THRESHOLDS.labelF1)})`);
console.log(`intent accuracy  ${pct(intentAcc)}  (threshold ${pct(THRESHOLDS.intent)})`);
console.log(`ticket accuracy  ${pct(ticketAcc)}  (threshold ${pct(THRESHOLDS.ticket)})`);
console.log(`cost             $${cost.toFixed(4)}`);
if (misses.length) console.log(`\nMisses (${misses.length}/${results.length}):\n${misses.join("\n")}`);

// --- community answer checker ---
// Flagging a correct answer as wrong costs a support engineer a glance; letting
// a wrong one through leaves someone acting on bad advice. So every wrong answer
// must be caught, and most right ones should pass.
console.log("\nCommunity answer checker");
let wrongCaught = 0, wrongTotal = 0, rightPassed = 0, rightTotal = 0;
const answerMisses: string[] = [];
await Promise.all(
  ANSWER_FIXTURES.map(async (f) => {
    try {
      const { verdict, usage } = await verifyAnswer(f.question, f.answer, { track: false });
      cost += costOf(MODELS.smart, usage).costUsd;
      const flagged = verdict.verdict === "incorrect" || verdict.verdict === "partial";
      if (f.expected === "incorrect") {
        wrongTotal++;
        if (flagged) wrongCaught++;
        else answerMisses.push(`  wrong answer passed as ${verdict.verdict}: "${f.answer.slice(0, 70)}"`);
      } else {
        rightTotal++;
        if (verdict.verdict === "correct") rightPassed++;
        else answerMisses.push(`  right answer judged ${verdict.verdict}: "${f.answer.slice(0, 70)}" (${verdict.explanation})`);
      }
    } catch (err) {
      answerMisses.push(`  ERROR ${(err as Error).message}`);
    }
  }),
);
console.log(`wrong answers caught  ${wrongCaught}/${wrongTotal}  (must catch all)`);
console.log(`right answers passed  ${rightPassed}/${rightTotal}`);
if (answerMisses.length) console.log(answerMisses.join("\n"));
console.log(`total cost            $${cost.toFixed(4)}`);

const pass =
  microF1 >= THRESHOLDS.labelF1 &&
  intentAcc >= THRESHOLDS.intent &&
  ticketAcc >= THRESHOLDS.ticket &&
  wrongCaught / wrongTotal >= THRESHOLDS.wrongAnswersCaught &&
  rightPassed / rightTotal >= THRESHOLDS.rightAnswersPassed;
console.log(pass ? "\nPASS" : "\nFAIL");
process.exit(pass ? 0 : 1);
