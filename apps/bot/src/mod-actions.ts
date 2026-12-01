// Executes moderator actions requested from the dashboard. The API only writes
// a pending row; the bot (the only process holding a Discord session) claims
// and performs it, and records the outcome for the audit log.
import { ChannelType, type Client } from "discord.js";
import { db, emit, HELPER_ROLE, requireEnv, schema } from "@radar/shared";
import { and, eq, sql } from "drizzle-orm";

const { modActions, tickets } = schema;

async function claim(id: number) {
  const [row] = await db
    .update(modActions)
    .set({ status: "running" })
    .where(and(eq(modActions.id, id), eq(modActions.status, "pending")))
    .returning();
  return row;
}

async function finish(id: number, status: "done" | "failed", result: string) {
  await db.transaction(async (tx) => {
    await tx.update(modActions).set({ status, result, completedAt: new Date() }).where(eq(modActions.id, id));
    await emit("mod_action.changed", id, tx);
  });
}

async function openThread(client: Client, ticketId: number): Promise<string> {
  const ticket = await db.query.tickets.findFirst({ where: (t, { eq }) => eq(t.id, ticketId) });
  if (!ticket) throw new Error(`ticket ${ticketId} not found`);
  if (ticket.discordThreadId) return `thread already exists (${ticket.discordThreadId})`;

  const first = await db.query.messages.findFirst({ where: (m, { eq }) => eq(m.id, ticket.messageIds[0]!) });
  if (!first) throw new Error("source message not found");

  const channel = await client.channels.fetch(ticket.channelId);
  if (!channel || channel.type !== ChannelType.GuildText) throw new Error("source channel is not a text channel");
  const source = await channel.messages.fetch(first.discordId);

  const thread =
    source.thread ??
    (await source.startThread({
      name: `🎫 #${ticket.id} ${ticket.title}`.slice(0, 100),
      autoArchiveDuration: 1440,
      reason: `Support ticket #${ticket.id}`,
    }));
  await thread.send(
    `Hey <@${ticket.authorId}>, a member of the support team has picked this up as ticket **#${ticket.id}**.\n` +
      `> ${ticket.summary}\n` +
      `Priority **${ticket.priority}** · ${ticket.category}. We'll follow up here.`,
  );

  await db.transaction(async (tx) => {
    await tx.update(tickets).set({ status: "open", discordThreadId: thread.id, updatedAt: new Date() }).where(eq(tickets.id, ticket.id));
    await emit("ticket.changed", ticket.id, tx);
  });
  return `opened thread ${thread.id}`;
}

async function timeout(client: Client, authorId: string, minutes: number, reason: string): Promise<string> {
  const guild = await client.guilds.fetch(requireEnv("GUILD_ID"));
  const member = await guild.members.fetch(authorId);
  await member.timeout(minutes * 60_000, reason);
  return `timed out ${member.displayName} for ${minutes}m`;
}

/**
 * Give a member the Helper role, creating it the first time. Needs Manage
 * Roles, and the bot's own role must sit above it (a role the bot creates
 * does). Only ever runs because a moderator pressed the button.
 */
async function grantRole(client: Client, authorId: string, roleName: string): Promise<string> {
  const guild = await client.guilds.fetch(requireEnv("GUILD_ID"));
  const roles = await guild.roles.fetch();
  const role =
    roles.find((r) => r.name === roleName) ??
    (await guild.roles.create({ name: roleName, color: 0x2dd4bf, mentionable: false, reason: "Sturt's Station: recognising members whose answers are reliably right" }));
  const member = await guild.members.fetch(authorId);
  if (member.roles.cache.has(role.id)) return `${member.displayName} already has ${roleName}`;
  await member.roles.add(role, "Granted by a moderator from Sturt's Station's Helpers tab");
  return `gave ${member.displayName} the ${roleName} role`;
}

export async function runModAction(client: Client, id: number): Promise<void> {
  const action = await claim(id);
  if (!action) return; // another process got it, or it's not pending
  try {
    let result: string;
    if (action.type === "open_thread" && action.ticketId) {
      result = await openThread(client, action.ticketId);
    } else if (action.type === "timeout" && action.targetAuthorId) {
      const minutes = Number(action.params.minutes ?? 10);
      result = await timeout(client, action.targetAuthorId, minutes, String(action.params.reason ?? "Flagged by Sturt's Station"));
    } else if (action.type === "grant_role" && action.targetAuthorId) {
      result = await grantRole(client, action.targetAuthorId, String(action.params.role ?? HELPER_ROLE));
    } else {
      throw new Error(`unknown action ${action.type}`);
    }
    await finish(id, "done", result);
    console.log(`[mod] #${id} ${action.type}: ${result}`);
  } catch (err) {
    await finish(id, "failed", (err as Error).message);
    console.error(`[mod] #${id} ${action.type} failed:`, (err as Error).message);
  }
}

/** Pick up anything requested while the bot was offline. */
export async function runPendingModActions(client: Client): Promise<void> {
  const pending = await db.select({ id: modActions.id }).from(modActions).where(eq(modActions.status, "pending"));
  // Actions stuck in 'running' from a crash are failed rather than retried: re-running a timeout is harmless but a duplicate thread post isn't.
  await db
    .update(modActions)
    .set({ status: "failed", result: "interrupted by bot restart", completedAt: new Date() })
    .where(and(eq(modActions.status, "running"), sql`${modActions.requestedAt} < now() - interval '2 minutes'`));
  for (const { id } of pending) await runModAction(client, id);
}

