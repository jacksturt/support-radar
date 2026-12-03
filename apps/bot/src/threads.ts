// Ticket threads: the Discord thread a ticket has (tickets.discord_thread_id,
// opened from the dashboard, by /engineer, or by /ticket) is mirrored into the
// database so the ticket drawer can show the conversation. Only ticket
// threads, only under watched channels, and stored only: thread messages are
// never analyzed (no LLM call, no budget, no labels, no risk) and never shown
// in the feed. See /docs/discord-bot#ticket-threads and
// /docs/decisions#ticket-threads-in-the-drawer.
import type { AnyThreadChannel, Channel, Client, GuildBasedChannel } from "discord.js";
import { db, schema } from "@radar/shared";
import { and, desc, eq, gt, inArray, isNotNull } from "drizzle-orm";
import { markReplies } from "./answers.js";
import { ingestMessage } from "./ingest.js";

const { tickets } = schema;

/** Messages re-read per thread when it's first seen (a ticket links it) and on boot. */
export const THREAD_BACKFILL_LIMIT = 100;
/** On boot, only threads of tickets active this recently are re-read... */
export const THREAD_BACKFILL_DAYS = 14;
/** ...and at most this many, newest first, to bound Discord calls on a restart. */
export const THREAD_BACKFILL_MAX_THREADS = 100;

/** The ticket whose Discord thread this is, if any. */
export async function ticketForThread(threadId: string): Promise<number | null> {
  const [row] = await db.select({ id: tickets.id }).from(tickets).where(eq(tickets.discordThreadId, threadId)).orderBy(tickets.id).limit(1);
  return row?.id ?? null;
}

/**
 * For a message's channel: the parent channel's id if the channel is a
 * ticket's thread under a watched channel, otherwise null. `parentWatched` is
 * the bot's isWatchable (WATCH_CHANNEL_IDS, permissions, the staff channel).
 */
export async function ticketThreadParent(channel: Channel | null | undefined, parentWatched: (c: GuildBasedChannel | null) => boolean): Promise<string | null> {
  if (!channel?.isThread() || !channel.parentId) return null;
  if (!parentWatched(channel.parent)) return null;
  return (await ticketForThread(channel.id)) == null ? null : channel.parentId;
}

/**
 * Store a thread's latest messages, oldest first. Idempotent on the Discord id
 * (like the channel backfill), so overlapping with live events is harmless.
 * Returns how many were new.
 */
export async function backfillThread(thread: Pick<AnyThreadChannel, "id" | "parentId" | "messages">, selfId: string, limit = THREAD_BACKFILL_LIMIT): Promise<number> {
  if (!thread.parentId) return 0;
  const batch = await thread.messages.fetch({ limit });
  let added = 0;
  for (const msg of [...batch.values()].reverse()) if (await ingestMessage(msg, { selfId, parentChannelId: thread.parentId })) added++;
  return added;
}

/** Threads already re-read by this process, so repeated ticket.changed events don't refetch. */
const backfilled = new Set<string>();

/**
 * Re-read one ticket thread unless this process already has. Called on boot
 * and whenever a ticket changes: a ticket gains its thread id after the bot
 * has already posted in it (and the member may have replied), so the first
 * messages arrive here rather than through MessageCreate.
 */
export async function syncTicketThread(client: Client, threadId: string, parentWatched: (c: GuildBasedChannel | null) => boolean): Promise<number> {
  if (backfilled.has(threadId)) return 0;
  backfilled.add(threadId);
  try {
    const thread = await client.channels.fetch(threadId);
    if (!thread?.isThread() || !parentWatched(thread.parent)) return 0;
    return await backfillThread(thread, client.user!.id);
  } catch (err) {
    // A deleted thread, or one the bot can't read. Not retried until the next boot.
    console.warn(`[threads] backfill of thread ${threadId} failed: ${(err as Error).message}`);
    return 0;
  }
}

/** A ticket changed: if it has a thread this process hasn't read yet, read it. */
export async function onTicketChanged(client: Client, ticketId: number, parentWatched: (c: GuildBasedChannel | null) => boolean): Promise<void> {
  const ticket = await db.query.tickets.findFirst({ where: (t, { eq }) => eq(t.id, ticketId), columns: { discordThreadId: true } });
  if (ticket?.discordThreadId && !backfilled.has(ticket.discordThreadId)) {
    const added = await syncTicketThread(client, ticket.discordThreadId, parentWatched);
    if (added) console.log(`[threads] ticket #${ticketId}: stored ${added} thread messages`);
  }
}

/** On boot: re-read the threads of recently active tickets, closing the gap left by downtime. */
export async function backfillTicketThreads(client: Client, parentWatched: (c: GuildBasedChannel | null) => boolean): Promise<void> {
  const rows = await db
    .select({ threadId: tickets.discordThreadId })
    .from(tickets)
    .where(and(isNotNull(tickets.discordThreadId), gt(tickets.updatedAt, new Date(Date.now() - THREAD_BACKFILL_DAYS * 86_400_000))))
    .orderBy(desc(tickets.updatedAt))
    .limit(THREAD_BACKFILL_MAX_THREADS);
  let added = 0;
  for (const { threadId } of rows) if (threadId) added += await syncTicketThread(client, threadId, parentWatched);
  console.log(`[threads] backfill complete: ${rows.length} ticket threads, ${added} new messages`);
  await sweepReplies();
}

/**
 * After the thread backfill: tickets already replied to on Discord (in their
 * thread, or with a reply to one of their messages) stored before this rule
 * existed count as answered. Runs last so the threads it can read are read.
 * Each change emits ticket.changed, which this bot also hears; the swept
 * threads are marked read before commit, so that doesn't fetch them from
 * Discord again, past the backfill's 14-day and 100-thread caps.
 */
async function sweepReplies(): Promise<void> {
  try {
    const replied = await db.transaction(async (tx) => {
      const ids = await markReplies(tx);
      if (ids.length) {
        const threads = await tx.select({ threadId: tickets.discordThreadId }).from(tickets).where(inArray(tickets.id, ids));
        for (const { threadId } of threads) if (threadId) backfilled.add(threadId);
      }
      return ids;
    });
    if (replied.length) console.log(`[threads] ${replied.length} tickets already replied to on Discord: marked replied`);
  } catch (err) {
    console.error("[threads] reply sweep failed:", (err as Error).message);
  }
}
