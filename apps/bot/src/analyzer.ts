// Analysis worker. Messages are queued in Postgres (analysis_status='pending')
// and claimed with FOR UPDATE SKIP LOCKED, so the feed never waits on the LLM
// and a crash mid-analysis just leaves the row to be reclaimed.
import {
  BudgetExceededError,
  db,
  decayedRisk,
  emit,
  LABEL_INFO,
  LABEL_THRESHOLD,
  llmConfigured,
  schema,
  SUPPORT_INTENTS,
  type Label,
} from "@radar/shared";
import { and, desc, eq, lt, sql } from "drizzle-orm";
import { classify, ClassificationRefused, isRetryable, type Classification } from "./classify.js";
import { prefilter, type Signal } from "./prefilter.js";
import { upsertTicket } from "./tickets.js";
import { checkLinkedAnswer, linkAnswer } from "./answers.js";

const { messages, analyses, authors, riskEvents } = schema;

const CONCURRENCY = Number(process.env.ANALYZER_CONCURRENCY ?? 3);
const MAX_ATTEMPTS = 3;
const STALE_CLAIM_MS = 2 * 60_000;

type Claimed = typeof messages.$inferSelect;

async function claim(limit: number): Promise<Claimed[]> {
  const result = await db.execute<Record<string, unknown>>(sql`
    update messages set analysis_status = 'processing', claimed_at = now(), attempts = attempts + 1
    where id in (
      select id from messages
      where (analysis_status = 'pending')
         or (analysis_status = 'processing' and claimed_at < now() - ${`${STALE_CLAIM_MS} milliseconds`}::interval)
      order by id
      limit ${limit}
      for update skip locked
    )
    returning id`);
  const ids = result.rows.map((r) => Number(r.id));
  if (!ids.length) return [];
  return db.query.messages.findMany({ where: (m, { inArray }) => inArray(m.id, ids), orderBy: (m) => m.id });
}

async function loadContext(msg: Claimed) {
  const rows = await db
    .select({ content: messages.content, author: authors.displayName })
    .from(messages)
    .innerJoin(authors, eq(authors.id, messages.authorId))
    .where(and(eq(messages.channelId, msg.channelId), lt(messages.createdAt, msg.createdAt), sql`${messages.deletedAt} is null`))
    .orderBy(desc(messages.createdAt))
    .limit(10);
  const author = await db.query.authors.findFirst({ where: (a, { eq }) => eq(a.id, msg.authorId) });
  return { context: rows.reverse(), author };
}

type Result = {
  intent: string;
  sentiment: number;
  labelConfidence: Partial<Record<Label, number>>;
  rationale: string;
  ticket: Classification["ticket"];
  source: string;
  model: string | null;
  latencyMs: number | null;
};

function fromSignals(signals: Signal[], why: string): Result {
  return {
    intent: signals.length ? "abuse" : "chitchat",
    sentiment: 0,
    labelConfidence: Object.fromEntries(signals.map((s) => [s.label, s.confidence])),
    rationale: signals.length ? signals.map((s) => s.reason).join("; ") : why,
    ticket: null,
    source: "prefilter",
    model: null,
    latencyMs: null,
  };
}

async function analyze(msg: Claimed): Promise<Result> {
  const pre = await prefilter(msg);
  if (pre.conclusive) return fromSignals(pre.signals, "");
  if (!llmConfigured()) return fromSignals(pre.signals, "LLM not configured; automated signals only");

  const { context, author } = await loadContext(msg);
  try {
    const { result, latencyMs, model } = await classify({
      author: author?.displayName ?? "unknown",
      content: msg.content,
      context,
      authorHistory: author?.labelCounts ?? {},
      signals: pre.signals,
    });
    // Merge: the stronger of the model's and the prefilter's confidence wins.
    const labelConfidence: Partial<Record<Label, number>> = {};
    for (const l of result.labels) labelConfidence[l.label] = l.confidence;
    for (const s of pre.signals) labelConfidence[s.label] = Math.max(labelConfidence[s.label] ?? 0, s.confidence);
    return {
      intent: result.intent,
      sentiment: result.sentiment,
      labelConfidence,
      rationale: result.rationale,
      ticket: SUPPORT_INTENTS.includes(result.intent) ? result.ticket : null,
      source: pre.signals.length ? "llm+prefilter" : "llm",
      model,
      latencyMs,
    };
  } catch (err) {
    if (err instanceof BudgetExceededError || err instanceof ClassificationRefused) {
      return fromSignals(pre.signals, err.message);
    }
    throw err;
  }
}

async function persist(msg: Claimed, r: Result): Promise<void> {
  const shown = (Object.entries(r.labelConfidence) as [Label, number][])
    .filter(([, c]) => c >= LABEL_THRESHOLD)
    .map(([l]) => l);

  const replyId = await db.transaction(async (tx) => {
    // One author at a time: keeps risk math and ticket merging race-free.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"author:" + msg.authorId}))`);

    const previous = await tx.query.analyses.findFirst({ where: (a, { eq }) => eq(a.messageId, msg.id) });
    const values = {
      sentiment: r.sentiment,
      intent: r.intent,
      labels: shown,
      labelConfidence: r.labelConfidence as Record<string, number>,
      rationale: r.rationale,
      ticket: r.ticket,
      source: r.source,
      model: r.model,
      latencyMs: r.latencyMs,
      createdAt: new Date(),
    };
    await tx
      .insert(analyses)
      .values({ messageId: msg.id, ...values })
      .onConflictDoUpdate({ target: analyses.messageId, set: values });
    await tx.update(messages).set({ analysisStatus: "done" }).where(eq(messages.id, msg.id));

    // Only labels that are new for this message count toward risk, so a
    // re-analysis after an edit doesn't double-charge the author.
    const added = shown.filter((l) => !previous?.labels.includes(l));
    if (added.length) {
      const author = await tx.query.authors.findFirst({ where: (a, { eq }) => eq(a.id, msg.authorId) });
      if (author) {
        const counts = { ...author.labelCounts };
        let delta = 0;
        for (const l of added) {
          counts[l] = (counts[l] ?? 0) + 1;
          delta += LABEL_INFO[l].riskWeight * (r.labelConfidence[l] ?? 0);
        }
        const risk = decayedRisk(author.riskScore, author.riskUpdatedAt) + delta;
        await tx.update(authors).set({ labelCounts: counts, riskScore: risk, riskUpdatedAt: new Date() }).where(eq(authors.id, author.id));
        await tx.insert(riskEvents).values({ authorId: author.id, messageId: msg.id, delta, labels: added });
        await emit("author.changed", author.id, tx);
      }
    }

    if (r.ticket) await upsertTicket(tx, msg, r.ticket);
    const linked = await linkAnswer(tx, msg, r.intent);
    await emit("analysis.done", msg.id, tx);
    return linked;
  });
  // Checking an answer is a slower LLM call; do it after commit so the feed
  // and the author lock aren't held up.
  if (replyId) void checkLinkedAnswer(replyId).catch((err) => console.error("[answers]", (err as Error).message));
}

async function fail(msg: Claimed, err: unknown): Promise<void> {
  const retry = isRetryable(err) && msg.attempts < MAX_ATTEMPTS;
  console.error(`[analyzer] message ${msg.id} attempt ${msg.attempts} failed${retry ? ", will retry" : ""}:`, (err as Error).message);
  await db.transaction(async (tx) => {
    await tx.update(messages).set({ analysisStatus: retry ? "pending" : "failed" }).where(eq(messages.id, msg.id));
    if (!retry) await emit("analysis.done", msg.id, tx);
  });
}

async function processOne(msg: Claimed): Promise<void> {
  try {
    await persist(msg, await analyze(msg));
  } catch (err) {
    await fail(msg, err);
  }
}

export function startAnalyzer(): { wake: () => void } {
  let running = false;
  let again = false;

  const drain = async () => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      do {
        again = false;
        let batch: Claimed[];
        while ((batch = await claim(CONCURRENCY)).length) {
          await Promise.all(batch.map(processOne));
        }
      } while (again);
    } catch (err) {
      console.error("[analyzer] drain failed:", (err as Error).message);
    } finally {
      running = false;
    }
  };

  // NOTIFY wakes us instantly; the interval is a safety net for missed
  // notifications, retries and stale claims.
  setInterval(() => void drain(), 5_000).unref();
  void drain();
  return { wake: () => void drain() };
}
