// "Talk to an Engineer", modelled on Railway's feature of the same name: a
// conversation with a person, not a ticket. A member types /engineer and
// presses Enter, a short form opens, and the bot opens ONE private thread with
// them in the channel they asked from and mentions the engineer role
// (ENGINEER_ROLE_ID), so engineers are added and reply in the same place.
// Account details stay out of public channels.
//
// No ticket is created here. If the conversation turns out to need tracking,
// anyone in the thread runs /e-ticket (e-ticket.ts) and Claude writes a ticket
// from the thread. The thread is recorded in engineer_threads so /e-ticket can
// tell it's one of these and who the member is.
import {
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  ModalBuilder,
  SlashCommandBuilder,
  TextInputStyle,
  ThreadAutoArchiveDuration,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
} from "discord.js";
import { db, optionalEnv, schema } from "@radar/shared";
import { upsertAuthor } from "./ingest.js";
import { textField } from "./requests.js";

/** The staff channel earlier versions created; still kept out of the feed if it exists. */
export const ENGINEER_CHANNEL = "talk-to-engineer";

// No options: everything is asked in the modal.
export const engineerCommand = new SlashCommandBuilder().setName("engineer").setDescription("Talk to a Railway engineer in a private thread");

export async function handleEngineerCommand(i: ChatInputCommandInteraction): Promise<void> {
  await i.showModal(
    new ModalBuilder()
      .setCustomId("engineer")
      .setTitle("Talk to an Engineer")
      .addLabelComponents(
        textField("summary", "What do you want to talk about?", TextInputStyle.Short, { required: true, max: 90, placeholder: "Deploys stuck at 'Building' since this morning" }),
        textField("details", "Anything we should know first? (optional)", TextInputStyle.Paragraph, { required: false, max: 1800, placeholder: "Error messages, what changed, what you've tried…" }),
        textField("project", "Project ID or URL (optional)", TextInputStyle.Short, { required: false, max: 200, placeholder: "https://railway.com/project/…" }),
      ),
  );
}

export async function handleEngineerModal(i: ModalSubmitInteraction): Promise<void> {
  const topic = i.fields.getTextInputValue("summary").trim();
  // Forms opened before this deploy have required details; new ones may leave it empty.
  const details = i.fields.getTextInputValue("details")?.trim() ?? "";
  const project = i.fields.getTextInputValue("project")?.trim() ?? "";
  await i.deferReply({ flags: MessageFlags.Ephemeral });

  // Run from inside a thread? Open it in that thread's channel.
  const channel = i.channel?.isThread() ? i.channel.parent : i.channel;
  if (!channel || channel.type !== ChannelType.GuildText) {
    await i.editReply("Talk to an Engineer works from a text channel. Try it in #help.");
    return;
  }

  const thread = await channel.threads.create({
    name: `🛠 ${topic}`.slice(0, 100),
    type: ChannelType.PrivateThread,
    invitable: false,
    autoArchiveDuration: ThreadAutoArchiveDuration.ThreeDays,
    reason: `Talk to an Engineer: ${i.user.tag}`,
  });
  await thread.members.add(i.user.id);

  // Remember the thread for /e-ticket. A database failure shouldn't stop the
  // conversation: the thread still works, /e-ticket just won't recognise it.
  try {
    await upsertAuthor(i.user, i.member && "displayName" in i.member ? i.member : null);
    await db.insert(schema.engineerThreads).values({ threadId: thread.id, authorId: i.user.id, channelId: channel.id, topic, project: project || null });
  } catch (err) {
    console.error("[engineer] could not record thread:", (err as Error).message);
  }

  const embed = new EmbedBuilder()
    .setColor(0x38bdf8)
    .setTitle(topic)
    .setAuthor({ name: i.user.tag, iconURL: i.user.displayAvatarURL() })
    .addFields({ name: "Project", value: project || "not provided" })
    .setFooter({ text: "Engineers: run /e-ticket here to turn this conversation into a ticket" })
    .setTimestamp();
  if (details) embed.setDescription(details);

  // Mentioning the role adds its members to the private thread (they must be able to see the channel).
  const roleId = optionalEnv("ENGINEER_ROLE_ID");
  await thread.send({
    content:
      `Hi <@${i.user.id}>, thanks for reaching out. ${roleId ? `<@&${roleId}> ` : ""}An engineer will reply in this thread. ` +
      "Only you and the Railway team can see it, so it's safe to share project details here.",
    embeds: [embed],
    allowedMentions: { users: [i.user.id], roles: roleId ? [roleId] : [] },
  });

  await i.editReply(`Thanks! An engineer has been notified. Continue in <#${thread.id}>.`);
  console.log(`[engineer] ${i.user.tag}: "${topic}" → thread ${thread.id}`);
}
