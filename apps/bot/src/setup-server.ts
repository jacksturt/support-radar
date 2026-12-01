// One-off, idempotent: shapes a blank Discord server into a Railway-style
// support community. Run with `npm run setup-server` after inviting the bot
// with Manage Channels.
import { ChannelType, Client, GatewayIntentBits, type Guild, type CategoryChannel } from "discord.js";
import { requireEnv } from "@radar/shared";

const LAYOUT: { category: string; channels: { name: string; topic: string }[] }[] = [
  {
    category: "📌 Info",
    channels: [
      { name: "announcements", topic: "Product updates and incident notices" },
      { name: "rules", topic: "Read before posting" },
    ],
  },
  {
    category: "🛟 Support",
    channels: [
      { name: "help", topic: "General questions about building on Railway" },
      { name: "deployments", topic: "Build and deploy problems, logs, healthchecks" },
      { name: "billing", topic: "Plans, invoices and usage" },
    ],
  },
  {
    category: "💬 Community",
    channels: [
      { name: "general", topic: "Hang out" },
      { name: "feature-requests", topic: "Ideas for the product team" },
      { name: "off-topic", topic: "Anything else" },
    ],
  },
];

const RULES = `**Welcome to the Railway Support Sim** 🚂
1. Be kind. Frustration is fine, insults aren't.
2. Railway staff will **never** DM you first or ask for your API tokens or password.
3. No spam, self-promotion or crypto.
4. Post in the right channel: #help, #deployments or #billing.
_This server is a test environment for Sturt's Station, an AI-assisted triage and moderation tool. Some members are bots with scripted personalities._`;

async function ensureCategory(guild: Guild, name: string): Promise<CategoryChannel> {
  const existing = guild.channels.cache.find((c) => c.type === ChannelType.GuildCategory && c.name === name);
  if (existing) return existing as CategoryChannel;
  return guild.channels.create({ name, type: ChannelType.GuildCategory });
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
await client.login(requireEnv("DISCORD_TOKEN"));
await new Promise<void>((resolve) => client.once("clientReady", () => resolve()));

const guild = await client.guilds.fetch(requireEnv("GUILD_ID"));
await guild.channels.fetch();
const ids: string[] = [];

for (const group of LAYOUT) {
  const parent = await ensureCategory(guild, group.category);
  for (const spec of group.channels) {
    let channel = guild.channels.cache.find((c) => c.type === ChannelType.GuildText && c.name === spec.name);
    if (!channel) {
      channel = await guild.channels.create({ name: spec.name, type: ChannelType.GuildText, parent, topic: spec.topic });
      console.log(`created #${spec.name}`);
    } else if (channel.type === ChannelType.GuildText && channel.parentId !== parent.id) {
      await channel.setParent(parent, { lockPermissions: false });
    }
    if (channel.type === ChannelType.GuildText) {
      ids.push(channel.id);
      if (spec.name === "rules") {
        const recent = await channel.messages.fetch({ limit: 1 });
        if (!recent.size) await channel.send(RULES);
      }
    }
  }
}

console.log("\nServer is ready. Optionally restrict the bot to these channels:");
console.log(`WATCH_CHANNEL_IDS=${ids.join(",")}`);
await client.destroy();
