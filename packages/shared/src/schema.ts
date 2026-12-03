import type { HelpOffered } from "./dto.js";
import {
  bigint,
  bigserial,
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const channels = pgTable("channels", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  category: text("category"),
  position: integer("position").notNull().default(0),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const authors = pgTable("authors", {
  id: text("id").primaryKey(),
  username: text("username").notNull(),
  displayName: text("display_name").notNull(),
  avatarUrl: text("avatar_url"),
  isBot: boolean("is_bot").notNull().default(false),
  riskScore: real("risk_score").notNull().default(0),
  riskUpdatedAt: ts("risk_updated_at"),
  labelCounts: jsonb("label_counts").$type<Record<string, number>>().notNull().default({}),
  // The customer organisation this member belongs to, set by a moderator from
  // their profile. A stand-in for linking Discord to Railway accounts and teams.
  org: text("org"),
  firstSeen: ts("first_seen").notNull().defaultNow(),
  lastSeen: ts("last_seen").notNull().defaultNow(),
});

export const messages = pgTable(
  "messages",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    discordId: text("discord_id").notNull().unique(),
    channelId: text("channel_id").notNull(),
    authorId: text("author_id").notNull(),
    content: text("content").notNull(),
    replyToDiscordId: text("reply_to_discord_id"),
    mentions: text("mentions").array().notNull().default([]),
    createdAt: ts("created_at").notNull(),
    editedAt: ts("edited_at"),
    deletedAt: ts("deleted_at"),
    // pending -> processing -> done | failed | skipped
    analysisStatus: text("analysis_status").notNull().default("pending"),
    claimedAt: ts("claimed_at"),
    attempts: integer("attempts").notNull().default(0),
    // Set only for messages in a ticket's Discord thread (channelId is then the
    // thread's id): the channel the thread hangs off. Thread messages are stored
    // for the ticket drawer, never analyzed, and kept out of the feed, the
    // header stats and profiles. See apps/bot/src/threads.ts.
    parentChannelId: text("parent_channel_id"),
  },
  (t) => [
    index("messages_channel_created_idx").on(t.channelId, t.createdAt),
    index("messages_author_created_idx").on(t.authorId, t.createdAt),
    index("messages_analysis_status_idx").on(t.analysisStatus),
    // Replies to a message: answer linking and markReplies (a Discord reply answers a ticket).
    index("messages_reply_to_idx").on(t.replyToDiscordId),
  ],
);

export type TicketSuggestion = {
  title: string;
  category: string;
  priority: string;
  summary: string;
};

/**
 * Risk ledger: one row each time a message adds to an author's risk, written in
 * the same transaction as authors.risk_score. authors.risk_score stays the fast
 * current value; this is the history behind it (the profile's risk chart).
 */
export const riskEvents = pgTable(
  "risk_events",
  {
    id: serial("id").primaryKey(),
    authorId: text("author_id")
      .notNull()
      .references(() => authors.id, { onDelete: "cascade" }),
    messageId: bigint("message_id", { mode: "number" }).references(() => messages.id, { onDelete: "set null" }),
    delta: real("delta").notNull(),
    labels: text("labels").array().notNull().default([]),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("risk_events_author_created_idx").on(t.authorId, t.createdAt)],
);

/**
 * Earlier versions of edited messages. messages.content always holds the latest
 * text; each edit first copies the text it replaces here, with the verdict that
 * text had, so "post a scam, then edit it into something harmless" leaves a
 * trail. Deletes don't need a row: a deleted message keeps its last text.
 */
export const messageRevisions = pgTable(
  "message_revisions",
  {
    id: serial("id").primaryKey(),
    messageId: bigint("message_id", { mode: "number" })
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    content: text("content").notNull(),
    /** The labels the analysis had given this version (empty if never analyzed). */
    labels: text("labels").array().notNull().default([]),
    rationale: text("rationale"),
    /** When this version was posted (or last edited into). */
    postedAt: ts("posted_at").notNull(),
    /** When an edit replaced it. */
    replacedAt: ts("replaced_at").notNull().defaultNow(),
  },
  (t) => [index("message_revisions_message_idx").on(t.messageId)],
);

export const analyses = pgTable("analyses", {
  messageId: bigint("message_id", { mode: "number" })
    .primaryKey()
    .references(() => messages.id, { onDelete: "cascade" }),
  sentiment: real("sentiment").notNull(),
  intent: text("intent").notNull(),
  labels: text("labels").array().notNull().default([]),
  labelConfidence: jsonb("label_confidence").$type<Record<string, number>>().notNull().default({}),
  rationale: text("rationale").notNull().default(""),
  ticket: jsonb("ticket").$type<TicketSuggestion | null>(),
  source: text("source").notNull(), // llm | prefilter | llm+prefilter
  model: text("model"),
  latencyMs: integer("latency_ms"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const tickets = pgTable(
  "tickets",
  {
    id: serial("id").primaryKey(),
    status: text("status").notNull().default("suggested"),
    title: text("title").notNull(),
    category: text("category").notNull(),
    priority: text("priority").notNull(),
    summary: text("summary").notNull(),
    authorId: text("author_id").notNull(),
    channelId: text("channel_id").notNull(),
    messageIds: bigint("message_ids", { mode: "number" }).array().notNull().default([]),
    discordThreadId: text("discord_thread_id"),
    // unanswered | answered (verified correct) | wrong_answer | unverified | replied (a human replied on Discord, by reply or in the ticket's thread; not checked)
    answerState: text("answer_state").notNull().default("unanswered"),
    // Talk to an Engineer (/engineer, apps/bot/src/engineer.ts). The member's
    // private thread is stored in discordThreadId; these hold the rest.
    engineerRequestedAt: ts("engineer_requested_at"),
    engineerDetails: text("engineer_details"),
    engineerProject: text("engineer_project"),
    /** Unused since 2026-12-02 (the staff thread was dropped); kept so old rows still load. */
    engineerStaffThreadId: text("engineer_staff_thread_id"),
    // Self-serve (apps/bot/src/self-serve.ts): the docs and earlier answers the
    // bot offered, and what the asker said. null | offered | solved | escalated
    selfServe: text("self_serve"),
    helpOffered: jsonb("help_offered").$type<HelpOffered>(),
    // Linear sync (apps/api/src/linear.ts). linearStateType mirrors the issue's
    // workflow state type, or "creating" while one API replica holds the claim.
    linearIssueId: text("linear_issue_id"),
    linearIdentifier: text("linear_identifier"),
    linearUrl: text("linear_url"),
    linearStateType: text("linear_state_type"),
    linearClaimedAt: ts("linear_claimed_at"),
    linearSyncedMessages: integer("linear_synced_messages").notNull().default(0),
    linearError: text("linear_error"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("tickets_category_created_idx").on(t.category, t.createdAt)],
);

/** Community answers linked to a ticket, each checked for correctness. */
export const ticketReplies = pgTable(
  "ticket_replies",
  {
    id: serial("id").primaryKey(),
    ticketId: integer("ticket_id").notNull(),
    messageId: bigint("message_id", { mode: "number" })
      .notNull()
      .unique()
      .references(() => messages.id, { onDelete: "cascade" }),
    // pending | correct | partial | incorrect | unsure | failed
    verdict: text("verdict").notNull().default("pending"),
    explanation: text("explanation"),
    model: text("model"),
    createdAt: ts("created_at").notNull().defaultNow(),
    checkedAt: ts("checked_at"),
  },
  (t) => [index("ticket_replies_ticket_idx").on(t.ticketId)],
);

/**
 * Private threads opened by /engineer: a conversation with the team, not a
 * ticket. /e-ticket inside one turns the conversation into a ticket and
 * records it here, so running it again updates that ticket.
 */
export const engineerThreads = pgTable("engineer_threads", {
  threadId: text("thread_id").primaryKey(),
  authorId: text("author_id").notNull(),
  channelId: text("channel_id").notNull(),
  topic: text("topic").notNull(),
  project: text("project"),
  ticketId: integer("ticket_id"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/**
 * A moderator's linked Linear account (Connect Linear in the Admin drawer).
 * Keyed by their Discord id from Sign in with Discord. Only the Linear user's
 * id and name are kept: the OAuth token is revoked right after the lookup.
 * Issues a moderator creates from the dashboard are assigned to this user.
 */
export const moderatorLinks = pgTable("moderator_links", {
  discordId: text("discord_id").primaryKey(),
  linearUserId: text("linear_user_id").notNull(),
  linearName: text("linear_name").notNull(),
  linkedAt: ts("linked_at").notNull().defaultNow(),
});

export const incidents = pgTable("incidents", {
  id: serial("id").primaryKey(),
  category: text("category").notNull(),
  status: text("status").notNull().default("active"),
  ticketIds: integer("ticket_ids").array().notNull().default([]),
  authorCount: integer("author_count").notNull().default(0),
  startedAt: ts("started_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  resolvedAt: ts("resolved_at"),
});

export const modActions = pgTable("mod_actions", {
  id: serial("id").primaryKey(),
  type: text("type").notNull(), // open_thread | join_thread | timeout | ban | grant_role
  targetAuthorId: text("target_author_id"),
  ticketId: integer("ticket_id"),
  params: jsonb("params").$type<Record<string, unknown>>().notNull().default({}),
  status: text("status").notNull().default("pending"), // pending | done | failed
  result: text("result"),
  requestedAt: ts("requested_at").notNull().defaultNow(),
  completedAt: ts("completed_at"),
  /** Who asked: a Discord user id from "Sign in with Discord", or "admin-token". Null before 2026-12-01. */
  requestedBy: text("requested_by"),
  requestedByName: text("requested_by_name"),
});

export const simRuns = pgTable("sim_runs", {
  id: serial("id").primaryKey(),
  scenario: text("scenario").notNull(),
  status: text("status").notNull().default("pending"), // pending | running | done | failed
  progress: integer("progress").notNull().default(0),
  total: integer("total").notNull().default(0),
  error: text("error"),
  createdAt: ts("created_at").notNull().defaultNow(),
  finishedAt: ts("finished_at"),
});

export const replyAssists = pgTable("reply_assists", {
  id: serial("id").primaryKey(),
  ticketId: integer("ticket_id").notNull(),
  kind: text("kind").notNull(), // points | freshen
  input: text("input"),
  output: jsonb("output").notNull(),
  model: text("model").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const llmUsage = pgTable("llm_usage", {
  id: serial("id").primaryKey(),
  day: date("day").notNull().defaultNow(),
  purpose: text("purpose").notNull(),
  model: text("model").notNull(),
  inputTokens: integer("input_tokens").notNull(),
  outputTokens: integer("output_tokens").notNull(),
  costUsd: real("cost_usd").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

// Transactional outbox. A trigger (see the custom migration) fires
// pg_notify('radar_events', 'id|type|ref') on every insert, so an event is only
// broadcast if the transaction that wrote it commits, and the bigserial id
// doubles as the SSE event id for Last-Event-ID replay.
export const events = pgTable("events", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  type: text("type").notNull(),
  refId: text("ref_id").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});
