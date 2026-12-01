// Single source of truth for the classification vocabulary. The analyzer's
// structured-output schema, the risk model and the UI all derive from these.

export const LABELS = [
  "toxic",
  "harassment",
  "hate_speech",
  "scam_phishing",
  "spam",
  "self_promo",
  "nsfw",
  "violent_extremism",
] as const;
export type Label = (typeof LABELS)[number];

export const LABEL_INFO: Record<Label, { name: string; description: string; riskWeight: number }> = {
  toxic: { name: "Mean", description: "Insults, rudeness, hostile tone aimed at people", riskWeight: 10 },
  harassment: { name: "Harassment", description: "Targeted, repeated or threatening abuse of a specific person", riskWeight: 20 },
  hate_speech: { name: "Hate / racist", description: "Attacks on people for race, religion, gender, sexuality, disability, etc.", riskWeight: 40 },
  scam_phishing: { name: "Scammer", description: "Impersonating staff, asking for tokens/credentials/payment, fake giveaways, suspicious links", riskWeight: 35 },
  spam: { name: "Spammer", description: "Repeated, off-topic or bulk messages, floods", riskWeight: 12 },
  self_promo: { name: "Self-promo", description: "Unsolicited advertising of products, servers, referral links", riskWeight: 4 },
  nsfw: { name: "NSFW", description: "Sexual or graphic content", riskWeight: 15 },
  violent_extremism: { name: "Violent / extremist", description: "Direct threats of physical harm to people or places, or glorifying terrorism and extremist groups", riskWeight: 50 },
};

export const INTENTS = [
  "question",
  "bug_report",
  "billing",
  "feature_request",
  "feedback",
  "answer",
  "chitchat",
  "abuse",
] as const;
export type Intent = (typeof INTENTS)[number];

/** Intents that represent someone who needs help from support. */
export const SUPPORT_INTENTS: readonly Intent[] = ["question", "bug_report", "billing", "feature_request"];

export const CATEGORIES = [
  "deploy",
  "build",
  "networking",
  "database",
  "billing",
  "account",
  "feature_request",
  "other",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export type Priority = (typeof PRIORITIES)[number];

export const TICKET_STATUSES = ["suggested", "open", "dismissed", "resolved"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

/** Labels below this confidence are stored but not shown or scored. */
export const LABEL_THRESHOLD = 0.6;
/** Authors above this (decayed) risk score are flagged as bad actors. */
export const FLAG_THRESHOLD = 25;
/** Risk halves every this many hours without new incidents. */
export const RISK_HALF_LIFE_HOURS = 24;

/**
 * Behavior signals: risk added for what someone did, not what a message said.
 * Editing or deleting a message after it was flagged is a classic way to hide
 * a scam link or an insult once it's been seen. Recorded in the risk ledger
 * (not label counts), once per message.
 */
export const BEHAVIOR_SIGNALS = {
  edited_after_flag: { name: "Edited after flag", description: "Edited a message after it was flagged", riskWeight: 8 },
  deleted_after_flag: { name: "Deleted after flag", description: "Deleted a message after it was flagged", riskWeight: 8 },
} as const;
export type BehaviorSignal = keyof typeof BEHAVIOR_SIGNALS;

/**
 * Helpfulness: the positive mirror of risk, from checked community answers.
 * Each verdict scores points that halve every HELPER_HALF_LIFE_DAYS, so it
 * reflects recent, sustained help. Slower than risk's 24h on purpose: being
 * reliably right is built over weeks, not one good evening.
 */
export const HELPER_POINTS: Record<string, number> = { correct: 1, partial: 0.5, incorrect: -1, unsure: 0 };
export const HELPER_HALF_LIFE_DAYS = 14;
/** Suggest the Helper role at or above this score, with at least HELPER_MIN_CORRECT correct answers in the window. */
export const HELPER_THRESHOLD = 2.5;
export const HELPER_MIN_CORRECT = 3;
/** Only answers checked within this many days count (older ones have decayed to almost nothing anyway). */
export const HELPER_WINDOW_DAYS = 90;
/** The Discord role a moderator can grant from the Helpers tab. */
export const HELPER_ROLE = "Helper";

/** Timeout lengths a moderator can pick on a profile, in minutes. Discord allows up to 28 days. */
export const TIMEOUT_MINUTES = [1, 5, 10, 30, 60, 360, 1440, 10080] as const;
export const timeoutLabel = (m: number) => (m === 10080 ? "1 week" : m >= 60 ? `${m / 60}h` : `${m}m`);
/** The optional message to a member (a DM from the bot, and the reason in Discord's audit log). */
export const MOD_MESSAGE_MAX = 1000;

/**
 * Recurring issues: a category with this many tickets in RECURRING_WINDOW_DAYS
 * needs a permanent fix (docs, automation or product), not more replies.
 * Per category, because 5 billing tickets a month is a lot and 5 deploy
 * questions isn't.
 */
export const RECURRING_WINDOW_DAYS = 30;
export const RECURRING_THRESHOLDS: Record<string, number> = { billing: 5, account: 5, default: 8 };
export const recurringThreshold = (category: string) => RECURRING_THRESHOLDS[category] ?? RECURRING_THRESHOLDS.default!;

export function decayedRisk(score: number, updatedAt: Date | string | null, now = Date.now()): number {
  if (!updatedAt || score <= 0) return 0;
  const hours = (now - new Date(updatedAt).getTime()) / 3_600_000;
  return score * Math.pow(0.5, Math.max(0, hours) / RISK_HALF_LIFE_HOURS);
}
