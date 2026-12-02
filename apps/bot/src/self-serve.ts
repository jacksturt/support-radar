// Self-serve help: when a new ticket appears (a question in a channel, or
// /ticket, where the offer is in the private reply), the bot replies with the Railway docs pages and earlier correct
// community answers that match it, and two buttons for the asker:
//   ✅ That solved it      → the ticket is resolved, nobody needs to step in
//   🙋 I still need help   → the ticket is escalated: priority goes up a level
//                            and the dashboard marks it "needs a human"
// Matching is keywords, not an LLM: it's free, instant and explainable, and it
// only replies when something matches. See /docs/decisions#self-serve-help-before-a-human.
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  type ButtonInteraction,
  type Client,
  type Message,
} from "discord.js";
import { db, emit, matchDocs, optionalEnv, schema, type Tx } from "@radar/shared";
import type { HelpOffered } from "@radar/shared/dto";
import { and, desc, eq, ne, sql } from "drizzle-orm";

const { tickets, ticketReplies, messages } = schema;

const STOPWORDS = new Set(
  "the and for with from that this have has not but can cant can't how what when where why who does doing into your you my our app help please after before just still any some about there their them they keep keeps getting error issue problem question".split(" "),
);
const terms = (text: string) => new Set((text.toLowerCase().match(/[a-z0-9_.$-]{3,}/g) ?? []).filter((w) => !STOPWORDS.has(w)));

/** An earlier ticket needs this many shared words with the new one to count as the same question. */
const MIN_SHARED_TERMS = 2;
/** Only reply to questions asked within this long. */
const MAX_AGE_MS = 30 * 60_000;

type TicketRow = typeof tickets.$inferSelect;

/** Docs pages and up to two earlier tickets in the same category whose checked-correct answer may help. */
export async function findHelp(ticket: Pick<TicketRow, "id" | "title" | "summary" | "category">): Promise<Omit<HelpOffered, "messageUrl">> {
  const text = `${ticket.title}. ${ticket.summary}`;
  const docs = matchDocs(text, ticket.category).map(({ title, url }) => ({ title, url }));

  const mine = terms(text);
  const candidates = await db
    .select({ ticketId: tickets.id, title: tickets.title, channelId: messages.channelId, discordId: messages.discordId })
    .from(ticketReplies)
    .innerJoin(tickets, eq(tickets.id, ticketReplies.ticketId))
    .innerJoin(messages, eq(messages.id, ticketReplies.messageId))
    .where(and(eq(ticketReplies.verdict, "correct"), eq(tickets.category, ticket.category), ne(tickets.id, ticket.id), sql`${messages.deletedAt} is null`))
    .orderBy(desc(tickets.createdAt))
    .limit(200);
  const guild = optionalEnv("GUILD_ID");
  const seen = new Set<number>();
  const answers = candidates
    .map((c) => ({ c, shared: [...terms(c.title)].filter((w) => mine.has(w)).length }))
    .filter(({ c, shared }) => shared >= MIN_SHARED_TERMS && !seen.has(c.ticketId) && seen.add(c.ticketId))
    .sort((a, b) => b.shared - a.shared)
    .slice(0, 2)
    .map(({ c }) => ({ ticketId: c.ticketId, title: c.title, url: `https://discord.com/channels/${guild}/${c.channelId}/${c.discordId}` }));
  return { docs, answers };
}

export const helpButtons = (ticketId: number) =>
  new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`help:solved:${ticketId}`).setLabel("That solved it").setEmoji("✅").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`help:more:${ticketId}`).setLabel("I still need help").setEmoji("🙋").setStyle(ButtonStyle.Secondary),
  );

export function helpEmbed(authorId: string, help: Omit<HelpOffered, "messageUrl">): EmbedBuilder {
  const lines = [
    ...help.docs.map((d) => `📘 [${d.title}](${d.url})`),
    ...help.answers.map((a) => `💬 [Answered before: ${a.title}](${a.url})`),
  ];
  return new EmbedBuilder()
    .setColor(0x8b5cf6)
    .setTitle("📚 These might help")
    .setDescription(`Hi <@${authorId}>! While the team takes a look, these might answer it:\n\n${lines.join("\n")}\n\nDid one of them solve it?`);
}

/** Whether a ticket should get the offer: not urgent (production is down: a docs link would be tone-deaf), not an /engineer conversation (they asked for a person), not already offered. */
export const wantsHelp = (ticket: Pick<TicketRow, "selfServe" | "priority" | "engineerRequestedAt">) =>
  optionalEnv("SELF_SERVE") !== "off" && !ticket.selfServe && ticket.priority !== "urgent" && !ticket.engineerRequestedAt;

/** Mark the offer as made. messageUrl is null when it was in a private (ephemeral) reply, which has no link. */
export async function recordOffer(ticketId: number, help: Omit<HelpOffered, "messageUrl">, messageUrl: string | null): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.update(tickets).set({ selfServe: "offered", helpOffered: { ...help, messageUrl } }).where(eq(tickets.id, ticketId));
    await emit("ticket.changed", ticketId, tx);
  });
}

/** Offer help on a new ticket from a message, once, as a reply to the question. Skips tickets with nothing that matches. */
export async function offerHelp(client: Client, ticketId: number): Promise<void> {
  const ticket = await db.query.tickets.findFirst({ where: (t, { eq }) => eq(t.id, ticketId) });
  if (!ticket || !wantsHelp(ticket)) return;
  const help = await findHelp(ticket);
  if (!help.docs.length && !help.answers.length) return;

  const payload = { embeds: [helpEmbed(ticket.authorId, help)], components: [helpButtons(ticket.id)], allowedMentions: { users: [ticket.authorId] } };
  let sent: Message;
  if (ticket.discordThreadId) {
    const thread = await client.channels.fetch(ticket.discordThreadId);
    if (!thread?.isTextBased() || !("send" in thread)) return;
    sent = await thread.send(payload);
  } else {
    const first = ticket.messageIds[0] ? await db.query.messages.findFirst({ where: (m, { eq }) => eq(m.id, ticket.messageIds[0]!) }) : null;
    // A backfill after a restart can open tickets for old questions: don't reply to those.
    if (!first || first.createdAt.getTime() < Date.now() - MAX_AGE_MS) return;
    const channel = await client.channels.fetch(ticket.channelId);
    if (!channel || channel.type !== ChannelType.GuildText) return;
    sent = await (await channel.messages.fetch(first.discordId)).reply(payload);
  }

  await recordOffer(ticket.id, help, sent.url);
  console.log(`[self-serve] ticket #${ticket.id}: offered ${help.docs.length} docs, ${help.answers.length} answers`);
}

const ESCALATE: Record<string, string> = { low: "medium", medium: "high" };

/** Record the asker's answer. Pure database work, so it can be tested without Discord. */
export async function answerHelp(tx: Tx, ticketId: number, answer: "solved" | "more"): Promise<TicketRow | null> {
  const ticket = await tx.query.tickets.findFirst({ where: (t, { eq }) => eq(t.id, ticketId) });
  if (!ticket || ticket.selfServe !== "offered") return null;
  const [row] = await tx
    .update(tickets)
    .set(
      answer === "solved"
        ? { selfServe: "solved", status: "resolved", updatedAt: new Date() }
        : { selfServe: "escalated", priority: ESCALATE[ticket.priority] ?? ticket.priority, updatedAt: new Date() },
    )
    .where(eq(tickets.id, ticketId))
    .returning();
  await emit("ticket.changed", ticketId, tx);
  return row ?? null;
}

export async function handleHelpButton(i: ButtonInteraction): Promise<void> {
  const [, answer, id] = i.customId.split(":");
  const ticketId = Number(id);
  const ticket = await db.query.tickets.findFirst({ where: (t, { eq }) => eq(t.id, ticketId) });
  if (!ticket) return void (await i.reply({ content: "That ticket no longer exists.", flags: MessageFlags.Ephemeral }));
  if (i.user.id !== ticket.authorId)
    return void (await i.reply({ content: `Only <@${ticket.authorId}> can answer this one.`, flags: MessageFlags.Ephemeral, allowedMentions: { users: [] } }));

  const updated = await db.transaction((tx) => answerHelp(tx, ticketId, answer === "solved" ? "solved" : "more"));
  if (!updated) return void (await i.reply({ content: "Already answered, thanks!", flags: MessageFlags.Ephemeral }));

  const embed = EmbedBuilder.from(i.message.embeds[0]!).setFooter({
    text: answer === "solved" ? "✅ Solved. Glad that helped!" : `🙋 Passed to the team.${ticket.discordThreadId || ticket.messageIds.length ? " Someone will reply here." : " Someone will open a thread with you."}`,
  });
  await i.update({ embeds: [embed], components: [] });
  console.log(`[self-serve] ticket #${ticketId}: ${answer === "solved" ? "solved by docs" : "escalated"}`);
}
