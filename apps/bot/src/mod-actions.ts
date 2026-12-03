// Executes moderator actions requested from the dashboard. The API only writes
// a pending row; the bot (the only process holding a Discord session) claims
// and performs it, and records the outcome for the audit log.
import { type AnyThreadChannel, ChannelType, type Client, type Guild, PermissionFlagsBits, type Role, type User } from "discord.js";
import { db, emit, HELPER_ROLE, requireEnv, schema, timeoutLabel } from "@radar/shared";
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

/** A Discord user id (snowflake), as opposed to "admin-token", "discord" or null. */
const isDiscordId = (id: string | null | undefined): id is string => !!id && /^\d{17,20}$/.test(id);

/** Who requested the action, from mod_actions.requested_by / requested_by_name. */
type Moderator = { id: string | null; name: string | null };

/** The name shown in the Audit result; never the raw Discord id. */
const modName = (mod: Moderator) => mod.name ?? "the moderator";

/**
 * Add the moderator who pressed "Open ticket thread" to the thread, so a
 * private thread (or one in a channel they don't follow) shows up for them.
 * Best effort: the thread still counts as opened if this fails (e.g. they
 * left the server), and the result says so.
 */
async function addModerator(thread: AnyThreadChannel, mod: Moderator): Promise<string> {
  if (!isDiscordId(mod.id)) return "";
  const who = modName(mod);
  try {
    // Threads auto-archive after 24 h, and Discord refuses to add members to an archived one (50083).
    if (thread.archived) await thread.setArchived(false, "Moderator joined ticket thread");
    await thread.members.add(mod.id);
    return `; added ${who}`;
  } catch (err) {
    return `; couldn't add ${who} (${(err as Error).message})`;
  }
}

async function openThread(client: Client, ticketId: number, mod: Moderator): Promise<string> {
  const ticket = await db.query.tickets.findFirst({ where: (t, { eq }) => eq(t.id, ticketId) });
  if (!ticket) throw new Error(`ticket ${ticketId} not found`);
  if (ticket.discordThreadId) {
    // The dashboard hides the button once a thread exists, so this is a safety net for two
    // near-simultaneous clicks or a direct POST to the open-thread route: add the requester anyway.
    const exists = `thread already exists (${ticket.discordThreadId})`;
    if (!isDiscordId(mod.id)) return exists;
    try {
      const existing = await client.channels.fetch(ticket.discordThreadId);
      if (!existing?.isThread()) return `${exists}; couldn't add ${modName(mod)} (it is no longer a thread)`;
      return `${exists}${await addModerator(existing, mod)}`;
    } catch (err) {
      return `${exists}; couldn't add ${modName(mod)} (${(err as Error).message})`;
    }
  }

  const channel = await client.channels.fetch(ticket.channelId);
  if (!channel || channel.type !== ChannelType.GuildText) throw new Error("source channel is not a text channel");
  const name = `🎫 #${ticket.id} ${ticket.title}`.slice(0, 100);

  // A ticket from a message gets a public thread on that message. A /ticket
  // request has no message (the member filled in a private form), so it gets
  // a private thread with them, like /engineer.
  let thread;
  if (ticket.messageIds[0]) {
    const first = await db.query.messages.findFirst({ where: (m, { eq }) => eq(m.id, ticket.messageIds[0]!) });
    if (!first) throw new Error("source message not found");
    const source = await channel.messages.fetch(first.discordId);
    thread = source.thread ?? (await source.startThread({ name, autoArchiveDuration: 1440, reason: `Support ticket #${ticket.id}` }));
  } else {
    thread = await channel.threads.create({ name, type: ChannelType.PrivateThread, invitable: false, autoArchiveDuration: 1440, reason: `Support ticket #${ticket.id}` });
    await thread.members.add(ticket.authorId);
  }
  await thread.send(
    `Hey <@${ticket.authorId}>, a member of the support team has picked this up as ticket **#${ticket.id}**.\n` +
      `> ${ticket.summary}\n` +
      `Priority **${ticket.priority}** · ${ticket.category}. We'll follow up here.`,
  );
  const added = await addModerator(thread, mod);

  await db.transaction(async (tx) => {
    await tx.update(tickets).set({ status: "open", discordThreadId: thread.id, updatedAt: new Date() }).where(eq(tickets.id, ticket.id));
    await emit("ticket.changed", ticket.id, tx);
  });
  return `opened thread ${thread.id}${added}`;
}

/**
 * A moderator clicked the link of a ticket's existing thread: add them if they
 * aren't in it yet. Returns null when there was nothing to do (already a member,
 * or no Discord account to add), and the caller then drops the request so it
 * never shows in Audit.
 */
async function joinThread(client: Client, ticketId: number, mod: Moderator): Promise<string | null> {
  if (!isDiscordId(mod.id)) return null;
  const ticket = await db.query.tickets.findFirst({ where: (t, { eq }) => eq(t.id, ticketId) });
  if (!ticket?.discordThreadId) throw new Error(`ticket ${ticketId} has no thread`);
  const thread = await client.channels.fetch(ticket.discordThreadId);
  if (!thread?.isThread()) throw new Error("the ticket's thread is no longer a thread");
  const member = thread.members.cache.has(mod.id) || (await thread.members.fetch({ member: mod.id }).then(() => true, () => false));
  if (member) return null;
  // Threads auto-archive after 24 h, and Discord refuses to add members to an archived one (50083).
  if (thread.archived) await thread.setArchived(false, "Moderator joined ticket thread");
  await thread.members.add(mod.id);
  return `added ${modName(mod)} to the thread (${thread.id})`;
}

const DEFAULT_REASON = "Flagged by Sturt's Station";
/** Discord's audit-log reason is capped at 512 characters. */
const auditReason = (message: string | undefined, fallback: string) => (message || fallback).slice(0, 512);

/**
 * DM the moderator's message to the member. Best effort: members can close
 * DMs from server members, so a failure is reported in the result, not thrown.
 */
async function tell(user: User, text: string): Promise<string> {
  try {
    await user.send(text);
    return "; DM sent";
  } catch {
    return "; DM not delivered (their DMs are closed)";
  }
}

/**
 * Discord answers a refused role change with a bare "Missing Permissions".
 * Check the two causes first so the Audit tab says which one it is and how to fix it.
 */
async function canManage(guild: Guild, role: Role): Promise<void> {
  const me = await guild.members.fetchMe();
  if (!me.permissions.has(PermissionFlagsBits.ManageRoles))
    throw new Error(`the bot's roles don't include Manage Roles (Server Settings → Roles → ${me.roles.highest.name} → Permissions)`);
  if (role.comparePositionTo(me.roles.highest) >= 0)
    throw new Error(`"${role.name}" is above the bot's highest role "${me.roles.highest.name}": drag "${me.roles.highest.name}" above it in Server Settings → Roles`);
}

async function timeout(client: Client, authorId: string, minutes: number, message?: string): Promise<string> {
  const guild = await client.guilds.fetch(requireEnv("GUILD_ID"));
  const member = await guild.members.fetch(authorId);
  await member.timeout(minutes * 60_000, auditReason(message, DEFAULT_REASON));
  const dm = message ? await tell(member.user, `You've been timed out in **${guild.name}** for ${timeoutLabel(minutes)}.\n> ${message}`) : "";
  return `timed out ${member.displayName} for ${timeoutLabel(minutes)}${dm}`;
}

/**
 * Ban by id, so it works even if they've already left. The DM goes first:
 * once banned they share no server with the bot and Discord may refuse it.
 * Their messages stay in Discord (and in the dashboard) as evidence.
 */
async function ban(client: Client, authorId: string, message?: string): Promise<string> {
  const guild = await client.guilds.fetch(requireEnv("GUILD_ID"));
  const user = await client.users.fetch(authorId);
  const me = await guild.members.fetchMe();
  if (!me.permissions.has(PermissionFlagsBits.BanMembers))
    throw new Error(`the bot's roles don't include Ban Members (Server Settings → Roles → ${me.roles.highest.name} → Permissions)`);
  const member = await guild.members.fetch(authorId).catch(() => null); // they may have left already
  if (member && !member.bannable)
    throw new Error(`${member.displayName}'s highest role "${member.roles.highest.name}" is above the bot's "${me.roles.highest.name}" (or they own the server)`);
  const dm = message ? await tell(user, `You've been banned from **${guild.name}**.\n> ${message}`) : "";
  await guild.members.ban(authorId, { reason: auditReason(message, DEFAULT_REASON) });
  return `banned ${user.displayName}${dm}`;
}

/**
 * Give a member the Helper role, creating it the first time. Needs Manage
 * Roles, and the bot's own role must sit above it (a role the bot creates
 * does). Only ever runs because a moderator pressed the button.
 */
async function grantRole(client: Client, authorId: string, roleName: string, message?: string): Promise<string> {
  const guild = await client.guilds.fetch(requireEnv("GUILD_ID"));
  const roles = await guild.roles.fetch();
  const role =
    roles.find((r) => r.name === roleName) ??
    (await guild.roles.create({ name: roleName, color: 0x2dd4bf, mentionable: false, reason: "Sturt's Station: recognising members whose answers are reliably right" }));
  await canManage(guild, role);
  const member = await guild.members.fetch(authorId);
  if (member.roles.cache.has(role.id)) return `${member.displayName} already has ${roleName}`;
  await member.roles.add(role, auditReason(message, "Granted by a moderator from Sturt's Station"));
  const dm = message ? await tell(member.user, `You've been given the **${roleName}** role in **${guild.name}**.\n> ${message}`) : "";
  return `gave ${member.displayName} the ${roleName} role${dm}`;
}

export async function runModAction(client: Client, id: number): Promise<void> {
  const action = await claim(id);
  if (!action) return; // another process got it, or it's not pending
  // Older timeouts stored the audit text as `reason`; new actions carry the moderator's `message`.
  const message = typeof action.params.message === "string" ? action.params.message : undefined;
  try {
    let result: string;
    if (action.type === "join_thread" && action.ticketId) {
      const joined = await joinThread(client, action.ticketId, { id: action.requestedBy, name: action.requestedByName });
      if (!joined) {
        // Nothing changed in Discord, so nothing for Audit: drop the hidden request.
        await db.delete(modActions).where(eq(modActions.id, id));
        console.log(`[mod] #${id} join_thread: nothing to do`);
        return;
      }
      result = joined;
    } else if (action.type === "open_thread" && action.ticketId) {
      result = await openThread(client, action.ticketId, { id: action.requestedBy, name: action.requestedByName });
    } else if (action.type === "timeout" && action.targetAuthorId) {
      const minutes = Number(action.params.minutes ?? 10);
      result = await timeout(client, action.targetAuthorId, minutes, message);
    } else if (action.type === "ban" && action.targetAuthorId) {
      result = await ban(client, action.targetAuthorId, message);
    } else if (action.type === "grant_role" && action.targetAuthorId) {
      result = await grantRole(client, action.targetAuthorId, String(action.params.role ?? HELPER_ROLE), message);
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

