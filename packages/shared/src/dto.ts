// Shapes sent to the browser. Kept free of server imports so the web app can use them.

export type AuthorDTO = {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  isBot: boolean;
  risk: number;
  flagged: boolean;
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
};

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
  /** unanswered | answered | wrong_answer | unverified */
  answerState: string;
  /**
   * Someone posted a message labeled scam_phishing that replies to the asker or
   * mentions them: a scammer is working this person. Sorts above everything.
   */
  scamTargeted: boolean;
  /** Set when the member asked for a human with /engineer. */
  engineer: { requestedAt: string; details: string | null; project: string | null; threadUrl: string | null; staffThreadUrl: string | null } | null;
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

export type UnansweredDTO = { message: MessageDTO; waitingMinutes: number };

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
};
