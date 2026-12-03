// Shapes sent to the browser. Kept free of server imports so the web app can use them.

/** What the bot offered an asker: Railway docs pages and earlier correct answers. */
export type HelpOffered = {
  docs: { title: string; url: string }[];
  answers: { ticketId: number; title: string; url: string }[];
  /** The bot's reply in Discord, so the buttons can be cleared once answered. */
  messageUrl: string | null;
};

export type AuthorDTO = {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  isBot: boolean;
  risk: number;
  /** When `risk` was computed: decay it from here (decayedRisk) to know the risk now. */
  riskAt: string;
  flagged: boolean;
  /** Customer organisation, if a moderator has set one. */
  org: string | null;
  labelCounts: Record<string, number>;
};

/** One step in an author's risk history: a message that added `delta` to their score. */
export type RiskEventDTO = { at: string; delta: number; labels: string[]; messageId: number | null };

/** Everything the Bad actors profile shows for one author. */
export type AuthorProfileDTO = {
  author: AuthorDTO;
  firstSeen: string;
  lastSeen: string;
  messageCount: number;
  /** Most recent first, up to 200, across every watched channel. */
  messages: MessageDTO[];
  /** Oldest first. The chart decays the score between steps (half-life in taxonomy.ts). */
  riskEvents: RiskEventDTO[];
  /** Moderator actions aimed at this author, newest first. */
  actions: ModActionDTO[];
  /** Their checked community answers: the Helpers side of the profile. */
  helpfulness: HelpfulnessDTO;
};

/** Verdict counts and the decayed helpfulness score (taxonomy.ts HELPER_*), over HELPER_WINDOW_DAYS. */
export type HelpfulnessCounts = { score: number; correct: number; partial: number; incorrect: number; unsure: number };

export type HelpfulnessDTO = HelpfulnessCounts & {
  /** Newest first, up to 20. */
  answers: { verdict: string; explanation: string | null; ticketId: number; ticketTitle: string | null; message: MessageDTO }[];
};

/** A row in the Helpers tab. */
export type HelperDTO = HelpfulnessCounts & {
  author: AuthorDTO;
  lastAnswerAt: string;
  /** Over the threshold: suggest the Helper role to a moderator. Never granted automatically. */
  suggested: boolean;
  /** The latest "grant Helper role" action for this person, if any. */
  roleAction: ModActionDTO | null;
};

/**
 * "IOPS between human interactions" made concrete: how quickly and how often
 * people get a human answer, over the last `windowDays`. See docs/decisions.md.
 */
export type IopsDTO = {
  windowDays: number;
  ticketsOpened: number;
  /** Median minutes from a ticket opening to its first human response (a linked answer or a staff thread). Null with no responses. */
  medianFirstReplyMinutes: number | null;
  /** Share of tickets opened in the window that got a human response within an hour (0-1). */
  repliedWithinHour: number | null;
  /** Checked community answers per day, and the share graded incorrect. */
  answersPerDay: number;
  wrongAnswerShare: number | null;
  resolvedPerDay: number;
};

/** One category in the Trends tab: is the same problem coming back? */
export type TrendDTO = {
  category: string;
  /** Tickets in the last RECURRING_WINDOW_DAYS, and the count that makes it a repeat issue. */
  count: number;
  threshold: number;
  recurring: boolean;
  /** Tickets per week for the last 8 weeks, oldest first. */
  weekly: number[];
  /** Words that keep showing up in this category's ticket titles. */
  terms: { term: string; count: number }[];
  /** Recent tickets, newest first, up to 5. */
  examples: { id: number; title: string; createdAt: string }[];
};

export type AnalysisDTO = {
  sentiment: number;
  intent: string;
  labels: string[];
  labelConfidence: Record<string, number>;
  rationale: string;
  source: string;
  latencyMs: number | null;
};

export type MessageDTO = {
  id: number;
  discordId: string;
  channelId: string;
  content: string;
  createdAt: string;
  editedAt: string | null;
  deletedAt: string | null;
  replyToDiscordId: string | null;
  analysisStatus: string;
  author: AuthorDTO;
  analysis: AnalysisDTO | null;
  ticketId: number | null;
  /** Earlier versions saved by edits (see MessageHistoryDTO). */
  revisions: number;
};

/** One version of a message's text, with the labels it had then. */
export type MessageVersionDTO = { content: string; labels: string[]; rationale: string | null; postedAt: string; replacedAt: string | null };

/** A message's edit history, moderators only (it includes deleted text). Versions are oldest first; the last is current. */
export type MessageHistoryDTO = { message: MessageDTO; versions: MessageVersionDTO[] };

export type TicketDTO = {
  id: number;
  status: string;
  title: string;
  category: string;
  priority: string;
  summary: string;
  channelId: string;
  messageIds: number[];
  discordThreadId: string | null;
  /** Link to the ticket's Discord thread (null without a thread or GUILD_ID). Its messages load with GET /api/messages?channel=<discordThreadId>. */
  threadUrl: string | null;
  /** unanswered | answered | wrong_answer | unverified | replied (a human replied on Discord: a reply to the asker's message or in the ticket thread) */
  answerState: string;
  /**
   * Someone posted a message labeled scam_phishing that replies to the asker or
   * mentions them: a scammer is working this person. Sorts above everything.
   */
  scamTargeted: boolean;
  /** Set when the member asked for a human with /engineer. */
  engineer: { requestedAt: string; details: string | null; project: string | null; threadUrl: string | null } | null;
  /** Docs and earlier answers the bot offered, and the asker's response (null until offered). */
  selfServe: { state: "offered" | "solved" | "escalated"; help: HelpOffered | null } | null;
  /** Linear issue created for this ticket (urgent/high only), if any. */
  linear: { identifier: string; url: string; state: string | null } | null;
  replyCount: number;
  createdAt: string;
  updatedAt: string;
  author: AuthorDTO;
};

export type TicketReplyDTO = {
  id: number;
  verdict: string;
  explanation: string | null;
  message: MessageDTO;
};

export type IncidentDTO = {
  id: number;
  category: string;
  status: string;
  ticketIds: number[];
  authorCount: number;
  startedAt: string;
  resolvedAt: string | null;
};

export type ChannelDTO = { id: string; name: string; category: string | null; position: number };

export type ModActionDTO = {
  id: number;
  type: string;
  targetAuthorId: string | null;
  ticketId: number | null;
  status: string;
  result: string | null;
  requestedAt: string;
  completedAt: string | null;
  /** For a timeout that succeeded: when it ends in Discord. */
  until: string | null;
  /** The moderator who asked ("Admin token" when the shared token was used); null for actions from before sign-in existed. */
  requestedBy: string | null;
};

export type SimRunDTO = {
  id: number;
  scenario: string;
  status: string;
  progress: number;
  total: number;
  error: string | null;
};

export type StatsDTO = {
  messagesLastHour: number;
  messagesPerMinute: number;
  avgSentiment: number | null;
  openTickets: number;
  flaggedAuthors: number;
  llmSpentToday: number;
  llmBudget: number;
};

export type SnapshotDTO = {
  lastEventId: number;
  channels: ChannelDTO[];
  stats: StatsDTO;
  incidents: IncidentDTO[];
  scenarios: { id: string; name: string; description: string }[];
};

/** SSE event payloads, keyed by event name. */
export type StreamEvents = {
  message: MessageDTO;
  ticket: TicketDTO;
  author: AuthorDTO;
  incident: IncidentDTO;
  channels: ChannelDTO[];
  mod_action: ModActionDTO;
  sim: SimRunDTO;
  /** Too far behind to replay: reload the snapshot, then carry on from this frame's id. */
  resync: { reason: string };
};

/** An organisation members are tagged with (free text in authors.org), for the org picker. */
export type OrgDTO = { name: string; members: number };
