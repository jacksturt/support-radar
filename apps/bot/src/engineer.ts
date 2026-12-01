// "Talk to an Engineer" (MVP), modelled on Railway's feature of the same name:
// a member runs /engineer, picks a category and urgency, and fills in a short
// form. The bot then
//   1. opens a private thread with them in the channel they asked from, where
//      an engineer replies (account details stay out of public channels), and
//   2. opens a thread in the staff-only #talk-to-engineer channel with the
//      request, their recent tickets and a link to the private thread.
//   3. records the request as a ticket (merged into their open ticket in the
//      same category if there is one), so it shows on the dashboard marked 🛠
//      and, if urgent or high, becomes a Linear issue.
// Nothing is answered automatically: a human engineer picks it up.
import {
  ActionRowBuilder,
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TextInputBuilder,
  TextInputStyle,
  ThreadAutoArchiveDuration,
  type CategoryChannel,
  type ChatInputCommandInteraction,
  type Guild,
  type ModalSubmitInteraction,
  type OverwriteResolvable,
  type TextChannel,
} from "discord.js";
import { db, optionalEnv, schema } from "@radar/shared";
import { FLAG_THRESHOLD } from "@radar/shared/taxonomy";
import { desc, eq } from "drizzle-orm";
import { upsertAuthor } from "./ingest.js";
import { upsertEngineerTicket } from "./tickets.js";

export const ENGINEER_CHANNEL = "talk-to-engineer";
const STAFF_CATEGORY = "🔒 Staff";

const CATEGORIES = ["deploy", "build", "networking", "database", "billing", "account", "other"] as const;
const URGENCY = [
  { value: "low", name: "Low: question, no rush", emoji: "🟢", color: 0x34d399 },
  { value: "medium", name: "Medium: something isn't working right", emoji: "🟡", color: 0xfbbf24 },
  { value: "high", name: "High: blocked, can't ship", emoji: "🟠", color: 0xfb923c },
  { value: "urgent", name: "Urgent: production is down", emoji: "🔴", color: 0xef4444 },
] as const;

export const engineerCommand = new SlashCommandBuilder()
  .setName("engineer")
  .setDescription("Talk to a Railway engineer about a problem")
  .addStringOption((o) =>
    o
      .setName("category")
      .setDescription("What is this about?")
      .setRequired(true)
      .addChoices(...CATEGORIES.map((c) => ({ name: c, value: c }))),
  )
  .addStringOption((o) =>
    o
      .setName("urgency")
      .setDescription("How badly is this affecting you?")
      .setRequired(true)
      .addChoices(...URGENCY.map((u) => ({ name: u.name, value: u.value }))),
  );

/** Find or create the staff-only channel. Visible to admins, the bot and ENGINEER_ROLE_ID. */
export async function ensureEngineerChannel(guild: Guild): Promise<TextChannel> {
  await guild.channels.fetch();
  const existing = guild.channels.cache.find((c) => c.type === ChannelType.GuildText && c.name === ENGINEER_CHANNEL);
  if (existing) return existing as TextChannel;

  const roleId = optionalEnv("ENGINEER_ROLE_ID");
  const overwrites: OverwriteResolvable[] = [
    { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
    {
      id: guild.client.user.id,
      allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.CreatePublicThreads, PermissionFlagsBits.SendMessagesInThreads],
    },
  ];
  if (roleId) overwrites.push({ id: roleId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessagesInThreads] });

  const parent =
    (guild.channels.cache.find((c) => c.type === ChannelType.GuildCategory && c.name === STAFF_CATEGORY) as CategoryChannel | undefined) ??
    (await guild.channels.create({ name: STAFF_CATEGORY, type: ChannelType.GuildCategory, permissionOverwrites: overwrites }));
  const channel = await guild.channels.create({
    name: ENGINEER_CHANNEL,
    type: ChannelType.GuildText,
    parent,
    topic: "Talk to an Engineer requests from /engineer. Staff only.",
    permissionOverwrites: overwrites,
  });
  console.log(`[engineer] created #${ENGINEER_CHANNEL}`);
  return channel;
}

export async function handleEngineerCommand(i: ChatInputCommandInteraction): Promise<void> {
  const category = i.options.getString("category", true);
  const urgency = i.options.getString("urgency", true);
  const field = (id: string, label: string, style: TextInputStyle, opts: { required: boolean; max: number; placeholder: string }) =>
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(opts.required).setMaxLength(opts.max).setPlaceholder(opts.placeholder),
    );
  await i.showModal(
    new ModalBuilder()
      .setCustomId(`engineer:${category}:${urgency}`)
      .setTitle("Talk to an Engineer")
      .addComponents(
        field("summary", "One-line summary", TextInputStyle.Short, { required: true, max: 90, placeholder: "Deploys stuck at 'Building' since this morning" }),
        field("details", "What's going on?", TextInputStyle.Paragraph, {
          required: true,
          max: 1800,
          placeholder: "Error messages, what changed, what you've already tried…",
        }),
        field("project", "Project ID or URL (optional)", TextInputStyle.Short, { required: false, max: 200, placeholder: "https://railway.com/project/…" }),
      ),
  );
}

export async function handleEngineerModal(i: ModalSubmitInteraction, staffChannel: TextChannel): Promise<void> {
  const [, category = "other", urgencyValue = "medium"] = i.customId.split(":");
  const urgency = URGENCY.find((u) => u.value === urgencyValue) ?? URGENCY[1];
  const summary = i.fields.getTextInputValue("summary").trim();
  const details = i.fields.getTextInputValue("details").trim();
  const project = i.fields.getTextInputValue("project").trim();
  await i.deferReply({ flags: MessageFlags.Ephemeral });

  // 1. Private thread with the member, where the engineer answers them.
  let userThreadId: string | null = null;
  if (i.channel?.type === ChannelType.GuildText) {
    const thread = await i.channel.threads.create({
      name: `🛠 ${summary}`.slice(0, 100),
      type: ChannelType.PrivateThread,
      invitable: false,
      autoArchiveDuration: ThreadAutoArchiveDuration.ThreeDays,
      reason: `Talk to an Engineer: ${i.user.tag}`,
    });
    await thread.members.add(i.user.id);
    await thread.send(
      `Hi <@${i.user.id}>, thanks for reaching out. An engineer has been notified and will reply in this thread. ` +
        `Only you and the Railway team can see it, so it's safe to share project details here.\n> ${summary}`,
    );
    userThreadId = thread.id;
  }

  // 2. Internal thread for the engineering team, with context.
  const recent = await db
    .select({ id: schema.tickets.id, title: schema.tickets.title, priority: schema.tickets.priority, status: schema.tickets.status })
    .from(schema.tickets)
    .where(eq(schema.tickets.authorId, i.user.id))
    .orderBy(desc(schema.tickets.updatedAt))
    .limit(3);
  const author = await db.query.authors.findFirst({ where: (a, { eq }) => eq(a.id, i.user.id) });

  const embed = new EmbedBuilder()
    .setColor(urgency.color)
    .setTitle(summary)
    .setDescription(details)
    .setAuthor({ name: i.user.tag, iconURL: i.user.displayAvatarURL() })
    .addFields(
      { name: "Member", value: `<@${i.user.id}>`, inline: true },
      { name: "Category", value: category, inline: true },
      { name: "Urgency", value: `${urgency.emoji} ${urgency.value}`, inline: true },
      { name: "Project", value: project || "not provided", inline: false },
      { name: "Reply to them in", value: userThreadId ? `<#${userThreadId}>` : `DM or <#${i.channelId}> (no private thread could be opened)`, inline: false },
      {
        name: "Recent Sturt's Station tickets",
        value: recent.length ? recent.map((t) => `#${t.id} · ${t.priority} · ${t.status} · ${t.title}`).join("\n").slice(0, 1024) : "none",
        inline: false,
      },
    )
    .setTimestamp();
  if (author && author.riskScore >= FLAG_THRESHOLD) embed.setFooter({ text: `⚠️ Risk score ${author.riskScore.toFixed(0)}: check the Bad actors panel before engaging` });

  const roleId = optionalEnv("ENGINEER_ROLE_ID");
  const staffThread = await staffChannel.threads.create({
    name: `${urgency.emoji} ${category} · ${i.user.username} · ${summary}`.slice(0, 100),
    autoArchiveDuration: ThreadAutoArchiveDuration.ThreeDays,
    reason: `Talk to an Engineer: ${i.user.tag}`,
  });

  // 3. Record it as a ticket for the dashboard. A database failure shouldn't
  // lose the request: the staff thread still gets posted, with the error.
  let ticketNote: string;
  try {
    // The member may never have posted, so make sure the dashboard knows who they are.
    await upsertAuthor(i.user, i.member && "displayName" in i.member ? i.member : null);
    const { ticketId, created } = await db.transaction((tx) =>
      upsertEngineerTicket(tx, {
        authorId: i.user.id,
        channelId: i.channelId ?? staffChannel.id,
        title: summary,
        category,
        priority: urgency.value,
        details,
        project: project || null,
        userThreadId,
        staffThreadId: staffThread.id,
      }),
    );
    ticketNote = created ? `#${ticketId} (new)` : `#${ticketId} (merged into their open ${category} ticket)`;
  } catch (err) {
    console.error("[engineer] could not record ticket:", (err as Error).message);
    ticketNote = "not recorded (database error, see bot logs)";
  }
  embed.addFields({ name: "Sturt's Station ticket", value: ticketNote, inline: false });
  await staffThread.send({ content: roleId ? `<@&${roleId}>` : undefined, embeds: [embed] });

  await i.editReply(
    userThreadId
      ? `Thanks! An engineer has been notified. Continue in <#${userThreadId}>.`
      : "Thanks! An engineer has been notified and will get back to you.",
  );
  console.log(`[engineer] ${i.user.tag}: ${urgency.value} ${category} "${summary}" → ticket ${ticketNote}`);
}
