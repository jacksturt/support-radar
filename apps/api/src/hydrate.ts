// Turns rows into the DTOs the browser consumes. Every SSE event and REST
// response goes through here so the live stream and initial page load agree.
import {
  db,
  dailyBudget,
  decayedRisk,
  FLAG_THRESHOLD,
  schema,
  spentToday,
  SUPPORT_INTENTS,
} from "@radar/shared";
import type {
  AuthorProfileDTO,
  AuthorDTO,
  ChannelDTO,
  IncidentDTO,
  MessageDTO,
  ModActionDTO,
  SimRunDTO,
  StatsDTO,
  TicketDTO,
  TicketReplyDTO,
  UnansweredDTO,
} from "@radar/shared/dto";
import { and, asc, desc, eq, gt, inArray, lt, sql, type SQL, type SQLWrapper } from "drizzle-orm";

const { messages, authors, analyses, tickets, ticketReplies, incidents, channels, modActions, simRuns, riskEvents } = schema;

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export function toAuthor(a: typeof authors.$inferSelect): AuthorDTO {
  const risk = decayedRisk(a.riskScore, a.riskUpdatedAt);
  return {
    id: a.id,
    username: a.username,
    displayName: a.displayName,
    avatarUrl: a.avatarUrl,
    isBot: a.isBot,
    risk: Math.round(risk * 10) / 10,
    flagged: risk >= FLAG_THRESHOLD,
    labelCounts: a.labelCounts,
  };
}

const ticketForMessage = sql<number | null>`(select t.id from tickets t where ${messages.id} = any(t.message_ids) order by t.id limit 1)`;

async function selectMessages(where: SQL | undefined, order: "asc" | "desc", limit: number): Promise<MessageDTO[]> {
  const rows = await db
    .select({ m: messages, a: authors, an: analyses, ticketId: ticketForMessage })
    .from(messages)
    .innerJoin(authors, eq(authors.id, messages.authorId))
    .leftJoin(analyses, eq(analyses.messageId, messages.id))
    .where(where)
    .orderBy(order === "asc" ? asc(messages.createdAt) : desc(messages.createdAt), order === "asc" ? asc(messages.id) : desc(messages.id))
    .limit(limit);
  return rows.map(({ m, a, an, ticketId }) => ({
    id: m.id,
    discordId: m.discordId,
    channelId: m.channelId,
    content: m.deletedAt ? "" : m.content,
    createdAt: m.createdAt.toISOString(),
    editedAt: iso(m.editedAt),
    deletedAt: iso(m.deletedAt),
    replyToDiscordId: m.replyToDiscordId,
    analysisStatus: m.analysisStatus,
    author: toAuthor(a),
    analysis: an
      ? {
          sentiment: an.sentiment,
          intent: an.intent,
          labels: an.labels,
          labelConfidence: an.labelConfidence,
          rationale: an.rationale,
          source: an.source,
          latencyMs: an.latencyMs,
        }
      : null,
    ticketId: ticketId == null ? null : Number(ticketId),
  }));
}

export async function messageById(id: number): Promise<MessageDTO | null> {
  return (await selectMessages(eq(messages.id, id), "asc", 1))[0] ?? null;
}

export async function messagesByIds(ids: number[]): Promise<MessageDTO[]> {
  if (!ids.length) return [];
  return selectMessages(inArray(messages.id, ids), "asc", ids.length);
}

/** Latest `limit` messages in a channel (optionally before a cursor), oldest first. */
export async function channelMessages(channelId: string, beforeId: number | null, limit: number): Promise<MessageDTO[]> {
  const where = and(eq(messages.channelId, channelId), beforeId ? lt(messages.id, beforeId) : undefined);
  return (await selectMessages(where, "desc", limit)).reverse();
}

export async function authorById(id: string): Promise<AuthorDTO | null> {
  const a = await db.query.authors.findFirst({ where: (t, { eq }) => eq(t.id, id) });
  return a ? toAuthor(a) : null;
}

/** The Bad actors profile: messages, risk history and moderator actions for one author. */
export async function authorProfile(id: string): Promise<AuthorProfileDTO | null> {
  const a = await db.query.authors.findFirst({ where: (t, { eq }) => eq(t.id, id) });
  if (!a) return null;
  const [msgs, events, actions, [count]] = await Promise.all([
    selectMessages(eq(messages.authorId, id), "desc", 200),
    db.select().from(riskEvents).where(eq(riskEvents.authorId, id)).orderBy(asc(riskEvents.createdAt), asc(riskEvents.id)).limit(1000),
    db.select().from(modActions).where(eq(modActions.targetAuthorId, id)).orderBy(desc(modActions.id)).limit(20),
    db.select({ n: sql<number>`count(*)::int` }).from(messages).where(eq(messages.authorId, id)),
  ]);
  return {
    author: toAuthor(a),
    firstSeen: a.firstSeen.toISOString(),
    lastSeen: a.lastSeen.toISOString(),
    messageCount: count?.n ?? 0,
    messages: msgs,
    riskEvents: events.map((e) => ({ at: e.createdAt.toISOString(), delta: e.delta, labels: e.labels, messageId: e.messageId })),
    actions: actions.map(toModAction),
  };
}

export async function riskyAuthors(): Promise<AuthorDTO[]> {
  const rows = await db.select().from(authors).where(gt(authors.riskScore, 0)).orderBy(desc(authors.riskScore)).limit(100);
  return rows.map(toAuthor).filter((a) => a.risk >= 1).sort((x, y) => y.risk - x.risk);
}

/** Link to a Discord channel or thread in the watched server. */
const discordUrl = (id: string | null) => (id && process.env.GUILD_ID ? `https://discord.com/channels/${process.env.GUILD_ID}/${id}` : null);

/**
 * A scam aimed at the ticket's asker: a scam-labeled message (alias m, joined
 * to its analysis as ma) from someone else in the same channel, during the
 * ticket's conversation, that mentions the asker or replies to one of the
 * ticket's messages. Shared by the 🚨 badge and the drawer's list so they
 * always agree.
 */
function scamAimedAt(t: { authorId: SQLWrapper; channelId: SQLWrapper; createdAt: SQLWrapper; updatedAt: SQLWrapper; messageIds: SQLWrapper }) {
  return sql`'scam_phishing' = any(ma.labels)
    and m.author_id <> ${t.authorId}
    and m.channel_id = ${t.channelId}
    and m.deleted_at is null
    and m.created_at >= ${t.createdAt} - interval '1 minute'
    and m.created_at <= ${t.updatedAt} + interval '2 hours'
    and (${t.authorId} = any(m.mentions)
         or m.reply_to_discord_id in (select q.discord_id from messages q where q.id = any(${t.messageIds})))`;
}

/** The scam messages behind a ticket's 🚨 badge, oldest first. */
export async function scamMessagesFor(ticketId: number): Promise<MessageDTO[]> {
  const t = { authorId: sql`t.author_id`, channelId: sql`t.channel_id`, createdAt: sql`t.created_at`, updatedAt: sql`t.updated_at`, messageIds: sql`t.message_ids` };
  return selectMessages(
    sql`${messages.id} in (select m.id from messages m join analyses ma on ma.message_id = m.id join tickets t on t.id = ${ticketId} where ${scamAimedAt(t)})`,
    "asc",
    20,
  );
}

async function selectTickets(where: SQL | undefined, limit = 200): Promise<TicketDTO[]> {
  const rows = await db
    .select({
      t: tickets,
      a: authors,
      replyCount: sql<number>`(select count(*)::int from ticket_replies r where r.ticket_id = ${tickets.id})`,
      // A scam-labeled message from someone else, aimed at the asker (a reply to
      // one of their ticket messages, or a mention), in the same channel, during
      // this ticket's conversation: from when it opened until 2 hours after its
      // last activity. Without the window, one scam reply would flag every
      // ticket that person ever had in the channel (Discord replies count as
      // mentions), including ones opened afterwards.
      scamTargeted: sql<boolean>`exists (select 1 from messages m join analyses ma on ma.message_id = m.id where ${scamAimedAt({
        authorId: tickets.authorId,
        channelId: tickets.channelId,
        createdAt: tickets.createdAt,
        updatedAt: tickets.updatedAt,
        messageIds: tickets.messageIds,
      })})`,
    })
    .from(tickets)
    .innerJoin(authors, eq(authors.id, tickets.authorId))
    .where(where)
    .orderBy(desc(tickets.updatedAt))
    .limit(limit);
  return rows.map(({ t, a, replyCount, scamTargeted }) => ({
    id: t.id,
    status: t.status,
    title: t.title,
    category: t.category,
    priority: t.priority,
    summary: t.summary,
    channelId: t.channelId,
    messageIds: t.messageIds,
    discordThreadId: t.discordThreadId,
    answerState: t.answerState,
    scamTargeted: Boolean(scamTargeted),
    engineer: t.engineerRequestedAt
      ? {
          requestedAt: t.engineerRequestedAt.toISOString(),
          details: t.engineerDetails,
          project: t.engineerProject,
          threadUrl: discordUrl(t.discordThreadId),
          staffThreadUrl: discordUrl(t.engineerStaffThreadId),
        }
      : null,
    linear: t.linearIdentifier && t.linearUrl ? { identifier: t.linearIdentifier, url: t.linearUrl, state: t.linearStateType } : null,
    replyCount: Number(replyCount),
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    author: toAuthor(a),
  }));
}

export async function ticketById(id: number): Promise<TicketDTO | null> {
  return (await selectTickets(eq(tickets.id, id), 1))[0] ?? null;
}

export async function ticketRepliesFor(ticketId: number): Promise<TicketReplyDTO[]> {
  const rows = await db.select().from(ticketReplies).where(eq(ticketReplies.ticketId, ticketId)).orderBy(asc(ticketReplies.id));
  const msgs = new Map((await messagesByIds(rows.map((r) => r.messageId))).map((m) => [m.id, m]));
  return rows.flatMap((r) => {
    const message = msgs.get(r.messageId);
    return message ? [{ id: r.id, verdict: r.verdict, explanation: r.explanation, message }] : [];
  });
}

export async function ticketList(statuses: string[]): Promise<TicketDTO[]> {
  return selectTickets(statuses.length ? inArray(tickets.status, statuses) : undefined);
}

export function toIncident(i: typeof incidents.$inferSelect): IncidentDTO {
  return {
    id: i.id,
    category: i.category,
    status: i.status,
    ticketIds: i.ticketIds,
    authorCount: i.authorCount,
    startedAt: i.startedAt.toISOString(),
    resolvedAt: iso(i.resolvedAt),
  };
}

export async function incidentById(id: number): Promise<IncidentDTO | null> {
  const i = await db.query.incidents.findFirst({ where: (t, { eq }) => eq(t.id, id) });
  return i ? toIncident(i) : null;
}

export async function activeIncidents(): Promise<IncidentDTO[]> {
  const rows = await db.select().from(incidents).where(eq(incidents.status, "active")).orderBy(desc(incidents.startedAt));
  return rows.map(toIncident);
}

export async function channelList(): Promise<ChannelDTO[]> {
  return db
    .select({ id: channels.id, name: channels.name, category: channels.category, position: channels.position })
    .from(channels)
    .orderBy(asc(channels.position));
}

export function toModAction(m: typeof modActions.$inferSelect): ModActionDTO {
  return {
    id: m.id,
    type: m.type,
    targetAuthorId: m.targetAuthorId,
    ticketId: m.ticketId,
    status: m.status,
    result: m.result,
    requestedAt: m.requestedAt.toISOString(),
    completedAt: iso(m.completedAt),
    until:
      m.type === "timeout" && m.status === "done" && m.completedAt
        ? new Date(m.completedAt.getTime() + Number(m.params.minutes ?? 10) * 60_000).toISOString()
        : null,
  };
}

export async function modActionById(id: number): Promise<ModActionDTO | null> {
  const m = await db.query.modActions.findFirst({ where: (t, { eq }) => eq(t.id, id) });
  return m ? toModAction(m) : null;
}

export async function recentModActions(): Promise<ModActionDTO[]> {
  return (await db.select().from(modActions).orderBy(desc(modActions.id)).limit(25)).map(toModAction);
}

export async function simRunById(id: number): Promise<SimRunDTO | null> {
  const r = await db.query.simRuns.findFirst({ where: (t, { eq }) => eq(t.id, id) });
  return r ? { id: r.id, scenario: r.scenario, status: r.status, progress: r.progress, total: r.total, error: r.error } : null;
}

export async function latestSimRun(): Promise<SimRunDTO | null> {
  const [r] = await db.select({ id: simRuns.id }).from(simRuns).orderBy(desc(simRuns.id)).limit(1);
  return r ? simRunById(r.id) : null;
}

export async function stats(): Promise<StatsDTO> {
  const [row] = (
    await db.execute<{ last_hour: number; last_10m: number; avg_sentiment: number | null; open_tickets: number }>(sql`
      select
        (select count(*)::int from messages where created_at > now() - interval '1 hour' and deleted_at is null) as last_hour,
        (select count(*)::int from messages where created_at > now() - interval '10 minutes' and deleted_at is null) as last_10m,
        (select avg(a.sentiment)::float from analyses a join messages m on m.id = a.message_id
           where m.created_at > now() - interval '1 hour') as avg_sentiment,
        (select count(*)::int from tickets where status in ('suggested', 'open')) as open_tickets`)
  ).rows;
  const flagged = (await riskyAuthors()).filter((a) => a.flagged).length;
  return {
    messagesLastHour: row?.last_hour ?? 0,
    messagesPerMinute: Math.round(((row?.last_10m ?? 0) / 10) * 10) / 10,
    avgSentiment: row?.avg_sentiment ?? null,
    openTickets: row?.open_tickets ?? 0,
    flaggedAuthors: flagged,
    llmSpentToday: Math.round((await spentToday()) * 10000) / 10000,
    llmBudget: dailyBudget(),
  };
}

/**
 * People who asked for help and haven't heard back. "Answered" is a heuristic:
 * a later message from someone else in the same channel that replies to them,
 * mentions them, or was classified as an answer, or a ticket thread exists.
 */
export async function unanswered(minMinutes = 2): Promise<UnansweredDTO[]> {
  const result = await db.execute<{ id: number }>(sql`
    select distinct on (m.author_id, m.channel_id) m.id
    from messages m
    join analyses a on a.message_id = m.id
    where a.intent in (${sql.join(SUPPORT_INTENTS.map((i) => sql`${i}`), sql`, `)})
      and m.deleted_at is null
      and m.created_at < now() - ${`${minMinutes} minutes`}::interval
      and m.created_at > now() - interval '24 hours'
      and not exists (
        select 1 from messages r
        left join analyses ra on ra.message_id = r.id
        where r.channel_id = m.channel_id
          and r.author_id <> m.author_id
          and r.created_at > m.created_at
          and r.deleted_at is null
          and (r.reply_to_discord_id = m.discord_id
               or m.author_id = any(r.mentions)
               or (ra.intent = 'answer' and r.created_at < m.created_at + interval '15 minutes'))
      )
      and not exists (
        select 1 from tickets t where m.id = any(t.message_ids) and (t.discord_thread_id is not null or t.status in ('dismissed', 'resolved'))
      )
    order by m.author_id, m.channel_id, m.created_at asc`);
  const ids = result.rows.map((r) => Number(r.id));
  const msgs = await messagesByIds(ids);
  const now = Date.now();
  return msgs
    .map((message) => ({ message, waitingMinutes: Math.floor((now - new Date(message.createdAt).getTime()) / 60_000) }))
    .sort((a, b) => b.waitingMinutes - a.waitingMinutes);
}
