// Cheap deterministic signals computed before (and sometimes instead of) the
// LLM call. They catch floods without spending tokens and give the model
// hints it can't see on its own, like posting rate.
import { db, schema, type Label } from "@radar/shared";
import { and, eq, gt, sql } from "drizzle-orm";

const { messages } = schema;

export type Signal = { label: Label; confidence: number; reason: string };
export type PrefilterResult = {
  signals: Signal[];
  /** True when the signals are conclusive enough to skip the LLM entirely. */
  conclusive: boolean;
};

const SCAM_PATTERNS: { re: RegExp; confidence: number; reason: string }[] = [
  { re: /\b(dm|message|pm)\s+me\b.{0,60}\b(token|password|api[\s_-]?key|seed|2fa|login)/i, confidence: 0.9, reason: "asks for credentials via DM" },
  { re: /\b(token|password|api[\s_-]?key)\b.{0,60}\b(dm|message|pm)\s+me\b/i, confidence: 0.9, reason: "asks for credentials via DM" },
  { re: /\b(free|giveaway|claim)\b.{0,40}\b(credits?|nitro|\$\d+)/i, confidence: 0.7, reason: "free credits / giveaway bait" },
  { re: /\brailway[-.](?!app\b|com\b|internal\b)[a-z0-9-]+\.(xyz|io|gg|net|co|ru|top|click|site|live)\b/i, confidence: 0.85, reason: "railway lookalike domain" },
  { re: /\b(official|real)\s+(railway\s+)?(support|staff|team|admin)\b/i, confidence: 0.5, reason: "claims to be official staff" },
  { re: /\bverify\s+your\s+(account|wallet)\b/i, confidence: 0.6, reason: "account verification bait" },
];

const PROMO_PATTERNS: { re: RegExp; confidence: number; reason: string }[] = [
  { re: /discord\.(gg|com\/invite)\//i, confidence: 0.65, reason: "Discord invite link" },
  { re: /\b\d{2,}x\b.{0,30}\b(guaranteed|gains?|moon)\b|\bairdrop\b|\$[A-Z]{3,10}\b.{0,40}\blaunch/i, confidence: 0.7, reason: "crypto pump language" },
];

const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

export async function prefilter(msg: { id: number; authorId: string; content: string; createdAt: Date }): Promise<PrefilterResult> {
  const signals: Signal[] = [];

  for (const p of SCAM_PATTERNS) if (p.re.test(msg.content)) signals.push({ label: "scam_phishing", confidence: p.confidence, reason: p.reason });
  for (const p of PROMO_PATTERNS) if (p.re.test(msg.content)) signals.push({ label: "self_promo", confidence: p.confidence, reason: p.reason });

  // Rate and duplicate checks look at the author's recent history.
  const since = new Date(msg.createdAt.getTime() - 10 * 60_000);
  const recent = await db
    .select({ content: messages.content, createdAt: messages.createdAt })
    .from(messages)
    // Chatting in your own ticket thread isn't flooding the channel: thread messages don't count.
    .where(
      and(
        eq(messages.authorId, msg.authorId),
        gt(messages.createdAt, since),
        sql`${messages.id} <> ${msg.id}`,
        sql`${messages.createdAt} <= ${msg.createdAt}`,
        sql`${messages.parentChannelId} is null`,
      ),
    );

  const lastMinute = recent.filter((r) => msg.createdAt.getTime() - r.createdAt.getTime() < 60_000).length;
  const duplicates = recent.filter((r) => normalize(r.content) === normalize(msg.content)).length;

  let conclusive = false;
  if (lastMinute >= 5) {
    signals.push({ label: "spam", confidence: 0.9, reason: `${lastMinute + 1} messages in the last minute` });
    conclusive = true;
  }
  if (duplicates >= 1 && msg.content.length > 15) {
    signals.push({ label: "spam", confidence: duplicates >= 2 ? 0.9 : 0.75, reason: `same message posted ${duplicates + 1} times in 10 minutes` });
    // A copy-paste of something we've already classified needs no second opinion.
    conclusive ||= duplicates >= 2;
  }

  return { signals: dedupe(signals), conclusive };
}

/** Keep the strongest signal per label. */
function dedupe(signals: Signal[]): Signal[] {
  const best = new Map<Label, Signal>();
  for (const s of signals) {
    const cur = best.get(s.label);
    if (!cur || s.confidence > cur.confidence) best.set(s.label, s);
  }
  return [...best.values()];
}
