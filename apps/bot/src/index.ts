import {
  ChannelType,
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  Partials,
  PermissionFlagsBits,
  type Channel,
  type Guild,
  type GuildBasedChannel,
  type Message,
  type TextChannel,
} from "discord.js";
import { db, emit, idleForever, listen, liveIntegrations, optionalEnv, railwayEnvironment, requireEnv, schema, waitForMigrations } from "@radar/shared";
import { notInArray } from "drizzle-orm";
import { startAnalyzer } from "./analyzer.js";
import { ENGINEER_CHANNEL, engineerCommand, handleEngineerCommand, handleEngineerModal } from "./engineer.js";
import { reconcileBans, recordRejoin, recordUnban } from "./bans.js";
import { eTicketCommand, handleETicketCommand } from "./e-ticket.js";
import { handleTicketCommand, handleTicketModal, ticketCommand } from "./requests.js";
import { handleHelpButton, offerHelp } from "./self-serve.js";
import { ingestDelete, ingestEdit, ingestMessage } from "./ingest.js";
import { backfillTicketThreads, onTicketChanged, ticketThreadParent } from "./threads.js";
import { runModAction, runPendingModActions } from "./mod-actions.js";

// Previews (PR environments) copy production's variables, including the
// Discord token: logging in there would take over production's session.
if (!liveIntegrations()) await idleForever(`bot stays offline in the ${railwayEnvironment()} environment (LIVE_INTEGRATIONS=on overrides)`);

// The api's pre-deploy runs migrations; a bot that starts first would fail every
// insert and claim against the old schema. Wait before logging in or claiming:
// the boot backfill then catches up on what was posted meanwhile.
await waitForMigrations({ label: "bot" });

const GUILD_ID = requireEnv("GUILD_ID");
const BACKFILL_LIMIT = 50;
const explicitChannels = new Set(optionalEnv("WATCH_CHANNEL_IDS").split(",").map((s) => s.trim()).filter(Boolean));

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
    // Unbans (GuildBanRemove), so "⛔ Banned" on the dashboard clears when someone is unbanned in Discord.
    GatewayIntentBits.GuildModeration,
  ],
  // Lets us receive edits/deletes for messages sent before this process started.
  partials: [Partials.Message, Partials.Channel],
});

function isWatchable(channel: GuildBasedChannel | null | undefined): channel is Extract<GuildBasedChannel, { type: ChannelType.GuildText | ChannelType.GuildAnnouncement }> {
  if (!channel || (channel.type !== ChannelType.GuildText && channel.type !== ChannelType.GuildAnnouncement)) return false;
  // Staff-only escalations stay out of the public feed (and out of LLM spend).
  if (channel.name === ENGINEER_CHANNEL) return false;
  if (explicitChannels.size) return explicitChannels.has(channel.id);
  const me = channel.guild.members.me;
  return Boolean(me && channel.permissionsFor(me).has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory]));
}

const watched = (msg: { guildId: string | null; channel: unknown }) =>
  msg.guildId === GUILD_ID && isWatchable(msg.channel as GuildBasedChannel);

/** The parent channel's id when the message is in a ticket's thread under a watched channel. */
const threadParent = async (msg: { guildId: string | null; channel: Channel | null }) =>
  msg.guildId === GUILD_ID ? ticketThreadParent(msg.channel, isWatchable) : null;

async function syncChannels(guild: Guild): Promise<void> {
  const all = await guild.channels.fetch();
  const rows = [...all.values()].filter(isWatchable).map((c) => ({
    id: c.id,
    name: c.name,
    category: c.parent?.name ?? null,
    position: (c.parent?.position ?? 0) * 1000 + c.position,
  }));
  await db.transaction(async (tx) => {
    for (const row of rows) {
      await tx
        .insert(schema.channels)
        .values(row)
        .onConflictDoUpdate({ target: schema.channels.id, set: { ...row, updatedAt: new Date() } });
    }
    if (rows.length) await tx.delete(schema.channels).where(notInArray(schema.channels.id, rows.map((r) => r.id)));
    await emit("channel.changed", "all", tx);
  });
  console.log(`[bot] watching ${rows.length} channels: ${rows.map((r) => "#" + r.name).join(", ")}`);
}

/**
 * Close the gap left by downtime: re-read the latest messages in each channel.
 * Inserts are idempotent on the Discord id, so overlap with live events is harmless.
 */
async function backfill(guild: Guild): Promise<void> {
  const selfId = client.user!.id;
  let added = 0;
  for (const channel of guild.channels.cache.values()) {
    if (!isWatchable(channel)) continue;
    try {
      const batch = await channel.messages.fetch({ limit: BACKFILL_LIMIT });
      for (const msg of [...batch.values()].reverse()) if (await ingestMessage(msg, { selfId })) added++;
    } catch (err) {
      console.warn(`[bot] backfill #${channel.name} failed: ${(err as Error).message}`);
    }
  }
  console.log(`[bot] backfill complete, ${added} new messages`);
}

// A message that opens a new ticket gets self-serve help: matching docs and earlier answers.
const analyzer = startAnalyzer({ onTicketCreated: (id) => void offerHelp(client, id).catch((err) => console.error("[self-serve]", (err as Error).message)) });

client.once(Events.ClientReady, async (c) => {
  console.log(`[bot] logged in as ${c.user.tag}`);
  const guild = await c.guilds.fetch(GUILD_ID);
  try {
    await guild.commands.set([engineerCommand.toJSON(), ticketCommand.toJSON(), eTicketCommand.toJSON()]);
    console.log("[bot] registered /engineer, /ticket and /e-ticket");
  } catch (err) {
    console.error("[bot] registering slash commands failed (needs the applications.commands scope):", (err as Error).message);
  }
  await syncChannels(guild);
  await backfill(guild);
  await runPendingModActions(c);
  await reconcileBans(guild).catch((err) => console.error("[bans] reconcile failed:", (err as Error).message));
  analyzer.wake();
  // Last: up to 100 Discord fetches, and nothing above waits on thread history.
  await backfillTicketThreads(c, isWatchable).catch((err) => console.error("[threads] backfill failed:", (err as Error).message));
});

const safe =
  <T extends unknown[]>(name: string, fn: (...args: T) => Promise<void>) =>
  (...args: T) =>
    fn(...args).catch((err) => console.error(`[bot] ${name} failed:`, err));

client.on(
  Events.MessageCreate,
  safe("messageCreate", async (msg: Message) => {
    if (watched(msg)) {
      await ingestMessage(msg, { selfId: client.user!.id });
      return;
    }
    // A ticket's thread: stored for the ticket drawer, never analyzed (threads.ts).
    const parentChannelId = await threadParent(msg);
    if (parentChannelId) await ingestMessage(msg, { selfId: client.user!.id, parentChannelId });
  }),
);

client.on(
  Events.MessageUpdate,
  safe("messageUpdate", async (_old, msg) => {
    if (!watched(msg) && !(await threadParent(msg))) return;
    const full = msg.partial ? await msg.fetch() : msg;
    // Embed unfurls also fire updates; only real content edits matter.
    if (!full.editedTimestamp) return;
    await ingestEdit(full, { selfId: client.user!.id });
  }),
);

client.on(
  Events.MessageDelete,
  safe("messageDelete", async (msg) => {
    if (msg.guildId !== GUILD_ID) return;
    await ingestDelete(msg);
  }),
);

client.on(
  Events.InteractionCreate,
  safe("interactionCreate", async (i) => {
    if (i.guildId !== GUILD_ID) return;
    try {
      if (i.isChatInputCommand() && i.commandName === "engineer") await handleEngineerCommand(i);
      else if (i.isChatInputCommand() && i.commandName === "ticket") await handleTicketCommand(i);
      else if (i.isChatInputCommand() && i.commandName === "e-ticket") await handleETicketCommand(i);
      // "engineer:" is the old customId (category and urgency were command options); forms opened before a deploy still submit with it.
      else if (i.isModalSubmit() && (i.customId === "engineer" || i.customId.startsWith("engineer:"))) {
        await handleEngineerModal(i);
      } else if (i.isModalSubmit() && i.customId === "ticket") await handleTicketModal(i);
      else if (i.isButton() && i.customId.startsWith("help:")) await handleHelpButton(i);
    } catch (err) {
      const content = "Sorry, that didn't go through. Please try again, or post in #help.";
      if (i.isRepliable()) await (i.deferred || i.replied ? i.editReply(content) : i.reply({ content, flags: MessageFlags.Ephemeral })).catch(() => {});
      throw err;
    }
  }),
);

// A dashboard ban stops holding when Discord lifts it, or when the member rejoins (only possible once unbanned).
client.on(
  Events.GuildBanRemove,
  safe("guildBanRemove", async (ban) => {
    if (ban.guild.id !== GUILD_ID) return;
    if (await recordUnban(ban.user.id, "Unbanned in Discord")) console.log(`[bans] ${ban.user.tag} unbanned in Discord`);
  }),
);
client.on(
  Events.GuildMemberAdd,
  safe("guildMemberAdd", async (member) => {
    if (member.guild.id !== GUILD_ID) return;
    if (await recordRejoin(member.id)) console.log(`[bans] ${member.user.tag} rejoined after a ban`);
  }),
);

for (const event of [Events.ChannelCreate, Events.ChannelUpdate, Events.ChannelDelete] as const) {
  client.on(
    event,
    safe(event, async () => {
      await syncChannels(await client.guilds.fetch(GUILD_ID));
    }),
  );
}

listen(
  (event) => {
    if (event.type === "message.created" || event.type === "message.updated") analyzer.wake();
    // A ticket that just got its thread (dashboard, /engineer, /e-ticket): read what's already in it.
    if (event.type === "ticket.changed" && client.isReady()) {
      void onTicketChanged(client, Number(event.refId), isWatchable).catch((err) => console.error("[threads]", (err as Error).message));
    }
    if (event.type === "mod_action.requested") void runModAction(client, Number(event.refId));
  },
  { label: "bot", onReconnect: () => void runPendingModActions(client) },
);

/**
 * Log in, retrying in-process instead of exiting. Every login attempt spends
 * one of Discord's ~1000 daily session starts, so a crash -> platform restart
 * -> crash loop can exhaust them within an hour and lock the bot out for a day.
 */
async function loginWithBackoff(): Promise<void> {
  const token = requireEnv("DISCORD_TOKEN");
  for (let attempt = 0; ; attempt++) {
    try {
      await client.login(token);
      return;
    } catch (err) {
      const message = (err as Error).message;
      let waitMs = Math.min(15 * 60_000, 30_000 * 2 ** attempt);
      if (message.includes("disallowed intents")) {
        console.error(
          '[bot] Discord rejected the gateway intents. In the developer portal, open this application -> Bot, enable "Server Members Intent" and "Message Content Intent", then Save Changes.',
        );
      } else if (message.includes("Not enough sessions remaining")) {
        const resetsAt = Date.parse(message.match(/resets at (\S+)/)?.[1] ?? "");
        if (Number.isFinite(resetsAt)) waitMs = Math.max(waitMs, resetsAt - Date.now() + 5_000);
        console.error(`[bot] Discord daily session-start limit reached; waiting until ${new Date(Date.now() + waitMs).toISOString()}`);
      } else {
        console.error(`[bot] login failed: ${message}`);
      }
      await client.destroy().catch(() => {});
      console.error(`[bot] retrying login in ${Math.round(waitMs / 1000)}s`);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
}

await loginWithBackoff();

const shutdown = async () => {
  console.log("[bot] shutting down");
  await client.destroy();
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

