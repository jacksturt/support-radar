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

export function decayedRisk(score: number, updatedAt: Date | string | null, now = Date.now()): number {
  if (!updatedAt || score <= 0) return 0;
  const hours = (now - new Date(updatedAt).getTime()) / 3_600_000;
  return score * Math.pow(0.5, Math.max(0, hours) / RISK_HALF_LIFE_HOURS);
}
