import { MessageReferenceType, type Message, type PartialMessage, type User, type GuildMember } from "discord.js";
import { BEHAVIOR_SIGNALS, db, emit, schema, type BehaviorSignal, type Tx } from "@radar/shared";
import { and, eq, sql } from "drizzle-orm";
import { markReplies } from "./answers.js";
import { addRisk, lockAuthor } from "./risk.js";

const { authors, messages, messageRevisions, riskEvents } = schema;

/** Messages older than this when first seen (backfill) are stored but not sent to the LLM. */
const ANALYZE_MAX_AGE_MS = 24 * 3_600_000;

export async function upsertAuthor(user: User, member?: GuildMember | null): Promise<void> {
  const displayName = member?.displayName ?? user.globalName ?? user.username;
  const avatarUrl = (member ?? user).displayAvatarURL({ size: 64 });
  await db
    .insert(authors)
    .values({ id: user.id, username: user.username, displayName, avatarUrl, isBot: user.bot })
    .onConflictDoUpdate({
      target: authors.id,
      set: { username: user.username, displayName, avatarUrl, lastSeen: sql`now()` },
    });
}

function renderContent(msg: Message): string {
  const parts = [msg.content];
  for (const a of msg.attachments.values()) parts.push(`[attachment: ${a.name}]`);
  for (const s of msg.stickers.values()) parts.push(`[sticker: ${s.name}]`);
  return parts.filter(Boolean).join("\n");
}

export type IngestOptions = {
  selfId: string;
  /**
   * Set for a message in a ticket's Discord thread: the thread's parent
   * channel. Thread messages are stored for the ticket drawer but never
   * analyzed (no LLM call, no labels, no risk). See threads.ts.
   */
  parentChannelId?: string;
};

/**
 * The message this one replies to, if any. Discord also sets a reference on a
 * forward (MessageReferenceType.Forward), which isn't a reply: it must not
 * answer a ticket (markReplies, linkAnswer) or show as "↪" in the feed.
 */
export const replyTarget = (msg: Pick<Message, "reference">): string | null =>
  msg.reference && msg.reference.type !== MessageReferenceType.Forward ? (msg.reference.messageId ?? null) : null;

/**
 * Store a Discord message. Idempotent on discord_id so live events and boot
 * backfill can overlap safely. Returns true if the row was new.
 */
export async function ingestMessage(msg: Message, opts: IngestOptions): Promise<boolean> {
  // Joins, pins and boosts have no content; they'd render as empty cards.
  if (msg.system) return false;
  await upsertAuthor(msg.author, msg.member);
  const fresh = Date.now() - msg.createdTimestamp < ANALYZE_MAX_AGE_MS;
  const skip = msg.author.id === opts.selfId || !fresh || Boolean(opts.parentChannelId);
  const replyTo = replyTarget(msg);

  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(messages)
      .values({
        discordId: msg.id,
        channelId: msg.channelId,
        authorId: msg.author.id,
        content: renderContent(msg),
        replyToDiscordId: replyTo,
        mentions: [...msg.mentions.users.keys()],
        createdAt: msg.createdAt,
        editedAt: msg.editedAt,
        analysisStatus: skip ? "skipped" : "pending",
        parentChannelId: opts.parentChannelId ?? null,
      })
      .onConflictDoNothing({ target: messages.discordId })
      .returning({ id: messages.id });
    const row = inserted[0];
    if (!row) return false;
    await emit("message.created", row.id, tx);
    // A person replied on Discord, in a ticket's thread or with a reply to one of
    // a ticket's messages: that ticket has an answer (markReplies excludes the asker).
    if (!msg.author.bot && msg.author.id !== opts.selfId) {
      if (opts.parentChannelId) await markReplies(tx, { threadId: msg.channelId });
      else if (replyTo) await markReplies(tx, { replyToDiscordId: replyTo });
    }
    return true;
  });
}

/**
 * Edits re-queue analysis: editing a harmless message into a scam is a classic
 * evasion trick. The text being replaced is saved first, with the labels it
 * had, so moderators can see every version (message_revisions). Editing a
 * flagged message also adds a little risk: the other half of the trick is
 * editing a scam into something harmless once it's been seen.
 */
export async function ingestEdit(msg: Message, opts: { selfId: string }): Promise<void> {
  const content = renderContent(msg);
  await db.transaction(async (tx) => {
    const current = await tx.query.messages.findFirst({ where: (m, { eq }) => eq(m.discordId, msg.id) });
    if (!current || current.content === content) return; // not stored, or nothing changed (an embed unfurl)
    await lockAuthor(tx, current.authorId);
    const analysis = await tx.query.analyses.findFirst({ where: (a, { eq }) => eq(a.messageId, current.id) });
    await tx.insert(messageRevisions).values({
      messageId: current.id,
      content: current.content,
      labels: analysis?.labels ?? [],
      rationale: analysis?.rationale ?? null,
      postedAt: current.editedAt ?? current.createdAt,
    });
    await tx
      .update(messages)
      .set({
        content,
        editedAt: msg.editedAt ?? new Date(),
        // Thread messages are never analyzed, edited or not.
        analysisStatus: msg.author.id === opts.selfId || current.parentChannelId ? "skipped" : "pending",
        attempts: 0,
      })
      .where(eq(messages.id, current.id));
    if (analysis?.labels.length) await behaviorRisk(tx, current.authorId, current.id, "edited_after_flag");
    await emit("message.updated", current.id, tx);
  });
}

/** Soft delete: the row and its last text are kept for moderators but hidden in the feed. */
export async function ingestDelete(msg: Message | PartialMessage): Promise<void> {
  await db.transaction(async (tx) => {
    const updated = await tx
      .update(messages)
      .set({ deletedAt: new Date() })
      .where(and(eq(messages.discordId, msg.id), sql`${messages.deletedAt} is null`))
      .returning({ id: messages.id, authorId: messages.authorId });
    const row = updated[0];
    if (!row) return;
    const analysis = await tx.query.analyses.findFirst({ where: (a, { eq }) => eq(a.messageId, row.id) });
    if (analysis?.labels.length) {
      await lockAuthor(tx, row.authorId);
      await behaviorRisk(tx, row.authorId, row.id, "deleted_after_flag");
    }
    await emit("message.deleted", row.id, tx);
  });
}

/** Add a behavior signal's risk, at most once per message and signal. */
async function behaviorRisk(tx: Tx, authorId: string, messageId: number, signal: BehaviorSignal): Promise<void> {
  const [already] = await tx
    .select({ id: riskEvents.id })
    .from(riskEvents)
    .where(and(eq(riskEvents.messageId, messageId), sql`${signal} = any(${riskEvents.labels})`))
    .limit(1);
  if (already) return;
  await addRisk(tx, authorId, messageId, BEHAVIOR_SIGNALS[signal].riskWeight, [signal], { countLabels: false });
}
