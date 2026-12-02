// Shared pieces of the request modals (/ticket and /engineer). Both commands
// take no options: typing the command and pressing Enter opens a form, and the
// category and urgency are dropdowns inside it, so nothing is typed in chat.
import {
  ChannelType,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  ThreadAutoArchiveDuration,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
} from "discord.js";
import { db } from "@radar/shared";
import { upsertAuthor } from "./ingest.js";
import { attachTicketThread, createRequestTicket } from "./tickets.js";

export const CATEGORIES = ["deploy", "build", "networking", "database", "billing", "account", "other"] as const;
export const URGENCY = [
  { value: "low", name: "Low: question, no rush", emoji: "🟢", color: 0x34d399 },
  { value: "medium", name: "Medium: something isn't working right", emoji: "🟡", color: 0xfbbf24 },
  { value: "high", name: "High: blocked, can't ship", emoji: "🟠", color: 0xfb923c },
  { value: "urgent", name: "Urgent: production is down", emoji: "🔴", color: 0xef4444 },
] as const;
export type Urgency = (typeof URGENCY)[number];

export const categorySelect = () =>
  new LabelBuilder().setLabel("What is this about?").setStringSelectMenuComponent(
    new StringSelectMenuBuilder()
      .setCustomId("category")
      .setPlaceholder("Pick a category")
      .addOptions(CATEGORIES.map((c) => ({ label: c, value: c }))),
  );

export const urgencySelect = () =>
  new LabelBuilder().setLabel("How badly is this affecting you?").setStringSelectMenuComponent(
    new StringSelectMenuBuilder()
      .setCustomId("urgency")
      .setPlaceholder("Pick an urgency")
      .addOptions(URGENCY.map((u) => ({ label: u.name, value: u.value, emoji: u.emoji }))),
  );

export const textField = (id: string, label: string, style: TextInputStyle, opts: { required: boolean; max: number; placeholder: string }) =>
  new LabelBuilder()
    .setLabel(label)
    .setTextInputComponent(new TextInputBuilder().setCustomId(id).setStyle(style).setRequired(opts.required).setMaxLength(opts.max).setPlaceholder(opts.placeholder));

/** The category and urgency picked in a submitted modal (with safe fallbacks). */
export function pickedCategoryAndUrgency(i: ModalSubmitInteraction): { category: string; urgency: Urgency } {
  // Forms opened before the dropdowns existed carry the choice in the customId ("engineer:<category>:<urgency>").
  const [, oldCategory, oldUrgency] = i.customId.split(":");
  const select = (id: string) => {
    try {
      return i.fields.getStringSelectValues(id)[0];
    } catch {
      return undefined;
    }
  };
  const category = select("category") ?? oldCategory ?? "other";
  const value = select("urgency") ?? oldUrgency ?? "medium";
  return { category: (CATEGORIES as readonly string[]).includes(category) ? category : "other", urgency: URGENCY.find((u) => u.value === value) ?? URGENCY[1] };
}

// ---------------------------------------------------------------------------
// /ticket: ask for help in a public thread. Unlike /engineer it isn't private
// or staff-only: the community can answer too, and the bot offers matching
// docs and earlier answers in the thread straight away.

export const ticketCommand = new SlashCommandBuilder().setName("ticket").setDescription("Open a support ticket: a thread where the team and community can help");

export async function handleTicketCommand(i: ChatInputCommandInteraction): Promise<void> {
  await i.showModal(
    new ModalBuilder()
      .setCustomId("ticket")
      .setTitle("Open a ticket")
      .addLabelComponents(
        categorySelect(),
        urgencySelect(),
        textField("summary", "One-line summary", TextInputStyle.Short, { required: true, max: 90, placeholder: "Can't connect my app to Postgres" }),
        textField("details", "What's going on?", TextInputStyle.Paragraph, { required: true, max: 1800, placeholder: "Error messages, what changed, what you've already tried…" }),
      ),
  );
}

/** Returns the new ticket's id so the caller can offer self-serve help in its thread. */
export async function handleTicketModal(i: ModalSubmitInteraction): Promise<number | null> {
  const { category, urgency } = pickedCategoryAndUrgency(i);
  const summary = i.fields.getTextInputValue("summary").trim();
  const details = i.fields.getTextInputValue("details").trim();
  await i.deferReply({ flags: MessageFlags.Ephemeral });

  if (i.channel?.type !== ChannelType.GuildText) {
    await i.editReply("Tickets can only be opened from a text channel. Try #help.");
    return null;
  }
  await upsertAuthor(i.user, i.member && "displayName" in i.member ? i.member : null);
  const ticketId = await db.transaction((tx) =>
    createRequestTicket(tx, { authorId: i.user.id, channelId: i.channelId!, title: summary, category, priority: urgency.value, summary: details }),
  );
  const thread = await i.channel.threads.create({
    name: `🎫 #${ticketId} ${summary}`.slice(0, 100),
    type: ChannelType.PublicThread,
    autoArchiveDuration: ThreadAutoArchiveDuration.ThreeDays,
    reason: `Ticket #${ticketId} from ${i.user.tag}`,
  });
  await thread.members.add(i.user.id);
  await thread.send(`🎫 **Ticket #${ticketId}** from <@${i.user.id}> · ${urgency.emoji} ${urgency.value} · ${category}\n**${summary}**\n> ${details.replace(/\n/g, "\n> ")}`);
  await db.transaction((tx) => attachTicketThread(tx, ticketId, thread.id));
  await i.editReply(`Ticket #${ticketId} is open. Continue in <#${thread.id}>.`);
  console.log(`[ticket] ${i.user.tag}: ${urgency.value} ${category} "${summary}" → #${ticketId}`);
  return ticketId;
}
