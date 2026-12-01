// The one place an author's risk changes. The score on `authors` is the fast
// current value; every change also writes a `risk_events` row in the same
// transaction (the history behind the profile's risk chart), and emits
// author.changed so the dashboard updates.
import { decayedRisk, emit, schema, type Tx } from "@radar/shared";
import { eq, sql } from "drizzle-orm";

const { authors, riskEvents } = schema;

/** Serialise risk changes per author, so concurrent analyses can't lose an update. */
export async function lockAuthor(tx: Tx, authorId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"author:" + authorId}))`);
}

/**
 * Add `delta` to an author's decayed risk and record why. `labels` are the
 * classifier labels newly applied by this message (also counted on the
 * author), or a behavior signal such as "edited_after_flag", which goes in the
 * ledger only. Call after lockAuthor in the same transaction.
 */
export async function addRisk(
  tx: Tx,
  authorId: string,
  messageId: number | null,
  delta: number,
  labels: string[],
  opts: { countLabels?: boolean } = {},
): Promise<void> {
  const author = await tx.query.authors.findFirst({ where: (a, { eq }) => eq(a.id, authorId) });
  if (!author) return;
  const counts = { ...author.labelCounts };
  if (opts.countLabels ?? true) for (const l of labels) counts[l] = (counts[l] ?? 0) + 1;
  const risk = decayedRisk(author.riskScore, author.riskUpdatedAt) + delta;
  await tx.update(authors).set({ labelCounts: counts, riskScore: risk, riskUpdatedAt: new Date() }).where(eq(authors.id, authorId));
  await tx.insert(riskEvents).values({ authorId, messageId, delta, labels });
  await emit("author.changed", authorId, tx);
}
