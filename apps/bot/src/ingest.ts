import type { Message, PartialMessage, User, GuildMember } from "discord.js";
import { db, emit, schema } from "@radar/shared";
import { and, eq, sql } from "drizzle-orm";

const { authors, messages } = schema;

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

/**
 * Store a Discord message. Idempotent on discord_id so live events and boot
 * backfill can overlap safely. Returns true if the row was new.
 */
export async function ingestMessage(msg: Message, opts: { selfId: string }): Promise<boolean> {
  // Joins, pins and boosts have no content; they'd render as empty cards.
  if (msg.system) return false;
  await upsertAuthor(msg.author, msg.member);
  const fresh = Date.now() - msg.createdTimestamp < ANALYZE_MAX_AGE_MS;
  const skip = msg.author.id === opts.selfId || !fresh;

  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(messages)
      .values({
        discordId: msg.id,
        channelId: msg.channelId,
        authorId: msg.author.id,
        content: renderContent(msg),
        replyToDiscordId: msg.reference?.messageId ?? null,
        mentions: [...msg.mentions.users.keys()],
        createdAt: msg.createdAt,
        editedAt: msg.editedAt,
        analysisStatus: skip ? "skipped" : "pending",
      })
      .onConflictDoNothing({ target: messages.discordId })
      .returning({ id: messages.id });
    const row = inserted[0];
    if (!row) return false;
    await emit("message.created", row.id, tx);
    return true;
  });
}

/** Edits re-queue analysis: editing a harmless message into a scam is a classic evasion trick. */
export async function ingestEdit(msg: Message, opts: { selfId: string }): Promise<void> {
  await db.transaction(async (tx) => {
    const updated = await tx
      .update(messages)
      .set({
        content: renderContent(msg),
        editedAt: msg.editedAt ?? new Date(),
        analysisStatus: msg.author.id === opts.selfId ? "skipped" : "pending",
        attempts: 0,
      })
      .where(eq(messages.discordId, msg.id))
      .returning({ id: messages.id });
    if (updated[0]) await emit("message.updated", updated[0].id, tx);
  });
}

/** Soft delete: the row is kept for the moderation audit trail but hidden in the feed. */
export async function ingestDelete(msg: Message | PartialMessage): Promise<void> {
  await db.transaction(async (tx) => {
    const updated = await tx
      .update(messages)
      .set({ deletedAt: new Date() })
      .where(and(eq(messages.discordId, msg.id), sql`${messages.deletedAt} is null`))
      .returning({ id: messages.id });
    if (updated[0]) await emit("message.deleted", updated[0].id, tx);
  });
}
