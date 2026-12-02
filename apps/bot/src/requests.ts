// Shared pieces of the request modals, and /ticket. Commands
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
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
} from "discord.js";
import { db } from "@radar/shared";
import { upsertAuthor } from "./ingest.js";
import { findHelp, helpButtons, helpEmbed, recordOffer, wantsHelp } from "./self-serve.js";
import { createRequestTicket } from "./tickets.js";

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
// /ticket: put a request straight onto the Sturt's Station dashboard. No
// thread, no public post: the member gets a private confirmation with any
// matching docs and earlier answers (and the self-serve buttons), and the
// ticket waits in the triage queue. Staff open a thread from the dashboard if
// it needs a conversation. Talking to a person now is /engineer instead.

export const ticketCommand = new SlashCommandBuilder().setName("ticket").setDescription("Open a support ticket for the Railway team (opens a private form)");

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

export async function handleTicketModal(i: ModalSubmitInteraction): Promise<void> {
  const { category, urgency } = pickedCategoryAndUrgency(i);
  const summary = i.fields.getTextInputValue("summary").trim();
  const details = i.fields.getTextInputValue("details").trim();
  await i.deferReply({ flags: MessageFlags.Ephemeral });

  // A thread's channel is its parent; staff open the ticket's thread there later.
  const channel = i.channel?.isThread() ? i.channel.parent : i.channel;
  if (!channel || channel.type !== ChannelType.GuildText) {
    await i.editReply("Tickets can only be opened from a text channel. Try #help.");
    return;
  }
  await upsertAuthor(i.user, i.member && "displayName" in i.member ? i.member : null);
  const ticketId = await db.transaction((tx) =>
    createRequestTicket(tx, { authorId: i.user.id, channelId: channel.id, title: summary, category, priority: urgency.value, summary: details }),
  );
  const confirmation = `🎫 **Ticket #${ticketId}** is with the Railway team (${urgency.emoji} ${urgency.value} · ${category}). Someone will open a thread with you here when they pick it up.`;

  // Self-serve help in the same private reply, so nothing is posted publicly.
  const ticket = await db.query.tickets.findFirst({ where: (t, { eq }) => eq(t.id, ticketId) });
  const help = ticket && wantsHelp(ticket) ? await findHelp(ticket) : null;
  if (help && (help.docs.length || help.answers.length)) {
    await i.editReply({ content: confirmation, embeds: [helpEmbed(i.user.id, help)], components: [helpButtons(ticketId)] });
    await recordOffer(ticketId, help, null);
  } else {
    await i.editReply(confirmation);
  }
  console.log(`[ticket] ${i.user.tag}: ${urgency.value} ${category} "${summary}" → #${ticketId}${help ? `, offered ${help.docs.length} docs` : ""}`);
}
