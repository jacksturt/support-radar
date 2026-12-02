// "Talk to an Engineer" (MVP), modelled on Railway's feature of the same name:
// a member types /engineer and presses Enter, and a form opens (category and
// urgency are dropdowns in it, so nothing is typed in chat). The bot then
//   1. opens ONE private thread with them in the channel they asked from, posts
//      the request there and mentions the engineer role (ENGINEER_ROLE_ID), so
//      engineers are added and reply in the same place; account details stay
//      out of public channels, and
//   2. records the request as a ticket (merged into their open ticket in the
//      same category if there is one), so it shows on the dashboard marked 🛠
//      and, if urgent or high, becomes a Linear issue. Internal context (their
//      other tickets, risk score) is on the dashboard, never in the thread.
// Nothing is answered automatically: a human engineer picks it up.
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
import { db, optionalEnv } from "@radar/shared";
import { upsertAuthor } from "./ingest.js";
import { categorySelect, pickedCategoryAndUrgency, textField, urgencySelect } from "./requests.js";
import { upsertEngineerTicket } from "./tickets.js";

/** The staff channel earlier versions created; still kept out of the feed if it exists. */
export const ENGINEER_CHANNEL = "talk-to-engineer";

// No options: everything is asked in the modal.
export const engineerCommand = new SlashCommandBuilder().setName("engineer").setDescription("Talk to a Railway engineer about a problem (opens a private form)");

export async function handleEngineerCommand(i: ChatInputCommandInteraction): Promise<void> {
  // Discord allows five components in a modal: two dropdowns and three text fields.
  await i.showModal(
    new ModalBuilder()
      .setCustomId("engineer")
      .setTitle("Talk to an Engineer")
      .addLabelComponents(
        categorySelect(),
        urgencySelect(),
        textField("summary", "One-line summary", TextInputStyle.Short, { required: true, max: 90, placeholder: "Deploys stuck at 'Building' since this morning" }),
        textField("details", "What's going on?", TextInputStyle.Paragraph, { required: true, max: 1800, placeholder: "Error messages, what changed, what you've already tried…" }),
        textField("project", "Project ID or URL (optional)", TextInputStyle.Short, { required: false, max: 200, placeholder: "https://railway.com/project/…" }),
      ),
  );
}

export async function handleEngineerModal(i: ModalSubmitInteraction): Promise<void> {
  const { category, urgency } = pickedCategoryAndUrgency(i);
  const summary = i.fields.getTextInputValue("summary").trim();
  const details = i.fields.getTextInputValue("details").trim();
  const project = i.fields.getTextInputValue("project").trim();
  await i.deferReply({ flags: MessageFlags.Ephemeral });

  // Run from inside a thread (say a /ticket thread)? Open it in that thread's channel.
  const channel = i.channel?.isThread() ? i.channel.parent : i.channel;
  if (!channel || channel.type !== ChannelType.GuildText) {
    await i.editReply("Talk to an Engineer works from a text channel. Try it in #help.");
    return;
  }

  // The one thread: private, with the member, where the engineer answers them.
  const thread = await channel.threads.create({
    name: `🛠 ${summary}`.slice(0, 100),
    type: ChannelType.PrivateThread,
    invitable: false,
    autoArchiveDuration: ThreadAutoArchiveDuration.ThreeDays,
    reason: `Talk to an Engineer: ${i.user.tag}`,
  });
  await thread.members.add(i.user.id);

  // Record it as a ticket for the dashboard. A database failure shouldn't lose
  // the request: the thread still gets the request, and the error is logged.
  let ticketNote = "";
  try {
    // The member may never have posted, so make sure the dashboard knows who they are.
    await upsertAuthor(i.user, i.member && "displayName" in i.member ? i.member : null);
    const { ticketId, created } = await db.transaction((tx) =>
      upsertEngineerTicket(tx, {
        authorId: i.user.id,
        channelId: channel.id,
        title: summary,
        category,
        priority: urgency.value,
        details,
        project: project || null,
        userThreadId: thread.id,
        staffThreadId: null,
      }),
    );
    ticketNote = created ? `Ticket #${ticketId}` : `Ticket #${ticketId} (added to your open ${category} ticket)`;
  } catch (err) {
    console.error("[engineer] could not record ticket:", (err as Error).message);
  }

  const embed = new EmbedBuilder()
    .setColor(urgency.color)
    .setTitle(summary)
    .setDescription(details)
    .setAuthor({ name: i.user.tag, iconURL: i.user.displayAvatarURL() })
    .addFields(
      { name: "Category", value: category, inline: true },
      { name: "Urgency", value: `${urgency.emoji} ${urgency.value}`, inline: true },
      { name: "Project", value: project || "not provided", inline: false },
    )
    .setTimestamp();
  if (ticketNote) embed.setFooter({ text: ticketNote });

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
  console.log(`[engineer] ${i.user.tag}: ${urgency.value} ${category} "${summary}" → thread ${thread.id}, ${ticketNote || "ticket not recorded"}`);
}
