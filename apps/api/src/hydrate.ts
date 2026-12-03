// Turns rows into the DTOs the browser consumes. Every SSE event and REST
// response goes through here so the live stream and initial page load agree.
import {
  db,
  dailyBudget,
  decayedRisk,
  FLAG_THRESHOLD,
  HELPER_HALF_LIFE_DAYS,
  HELPER_MIN_CORRECT,
  HELPER_POINTS,
  HELPER_THRESHOLD,
  HELPER_WINDOW_DAYS,
  RECURRING_WINDOW_DAYS,
  recurringThreshold,
  schema,
  spentToday,
  SUPPORT_INTENTS,
} from "@radar/shared";
import type {
  AuthorProfileDTO,
  AuthorDTO,
  ChannelDTO,
  HelperDTO,
  HelpfulnessCounts,
  HelpfulnessDTO,
  IncidentDTO,
  IopsDTO,
  MessageDTO,
  MessageHistoryDTO,
  ModActionDTO,
  SimRunDTO,
  StatsDTO,
  TicketDTO,
  TicketReplyDTO,
  TrendDTO,
  UnansweredDTO,
} from "@radar/shared/dto";
import { and, asc, desc, eq, gt, inArray, isNull, lt, sql, type SQL, type SQLWrapper } from "drizzle-orm";

const { messages, authors, analyses, tickets, ticketReplies, incidents, channels, modActions, simRuns, riskEvents, messageRevisions } = schema;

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
    riskAt: new Date().toISOString(),
    flagged: risk >= FLAG_THRESHOLD,
    org: a.org,
    labelCounts: a.labelCounts,
  };
}

const ticketForMessage = sql<number | null>`(select t.id from tickets t where ${messages.id} = any(t.message_ids) order by t.id limit 1)`;
const revisionCount = sql<number>`(select count(*)::int from message_revisions r where r.message_id = ${messages.id})`;

async function selectMessages(where: SQL | undefined, order: "asc" | "desc", limit: number): Promise<MessageDTO[]> {
  const rows = await db
    .select({ m: messages, a: authors, an: analyses, ticketId: ticketForMessage, revisions: revisionCount })
    .from(messages)
    .innerJoin(authors, eq(authors.id, messages.authorId))
    .leftJoin(analyses, eq(analyses.messageId, messages.id))
    .where(where)
    .orderBy(order === "asc" ? asc(messages.createdAt) : desc(messages.createdAt), order === "asc" ? asc(messages.id) : desc(messages.id))
    .limit(limit);
  return rows.map(({ m, a, an, ticketId, revisions }) => ({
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
    revisions: Number(revisions),
  }));
}

export async function messageById(id: number): Promise<MessageDTO | null> {
  return (await selectMessages(eq(messages.id, id), "asc", 1))[0] ?? null;
}

/**
 * A message for the public stream: null for a ticket-thread message
 * (parent_channel_id set), which only signed-in moderators may read.
 */
export async function publicMessageById(id: number): Promise<MessageDTO | null> {
  return (await selectMessages(and(eq(messages.id, id), isNull(messages.parentChannelId)), "asc", 1))[0] ?? null;
}

/** Whether a channel id is a ticket's Discord thread (moderators only: GET /api/messages checks this). */
export async function isThreadChannel(channelId: string): Promise<boolean> {
  const result = await db.execute(sql`
    select 1 where exists (select 1 from tickets where discord_thread_id = ${channelId})
      or exists (select 1 from messages where channel_id = ${channelId} and parent_channel_id is not null)`);
  return result.rows.length > 0;
}

export async function messagesByIds(ids: number[]): Promise<MessageDTO[]> {
  if (!ids.length) return [];
  return selectMessages(inArray(messages.id, ids), "asc", ids.length);
}

/**
 * Every version of a message, oldest first, ending with the current (or
 * deleted) text. Moderators only: it reveals deleted text, which the public
 * feed never sends.
 */
export async function messageHistory(id: number): Promise<MessageHistoryDTO | null> {
  const [message] = await selectMessages(eq(messages.id, id), "asc", 1);
  const row = await db.query.messages.findFirst({ where: (t, { eq }) => eq(t.id, id) });
  if (!message || !row) return null;
  const revs = await db.select().from(messageRevisions).where(eq(messageRevisions.messageId, id)).orderBy(asc(messageRevisions.replacedAt), asc(messageRevisions.id));
  return {
    message,
    versions: [
      ...revs.map((r) => ({ content: r.content, labels: r.labels, rationale: r.rationale, postedAt: r.postedAt.toISOString(), replacedAt: r.replacedAt.toISOString() })),
      {
        content: row.content,
        labels: message.analysis?.labels ?? [],
        rationale: message.analysis?.rationale ?? null,
        postedAt: (row.editedAt ?? row.createdAt).toISOString(),
        replacedAt: null,
      },
    ],
  };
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
  // Channel messages only: a ticket-thread message has no channel to jump to in the feed.
  const own = and(eq(messages.authorId, id), isNull(messages.parentChannelId));
  const [msgs, events, actions, [count], helpfulness] = await Promise.all([
    selectMessages(own, "desc", 200),
    db.select().from(riskEvents).where(eq(riskEvents.authorId, id)).orderBy(asc(riskEvents.createdAt), asc(riskEvents.id)).limit(1000),
    db.select().from(modActions).where(eq(modActions.targetAuthorId, id)).orderBy(desc(modActions.id)).limit(20),
    db.select({ n: sql<number>`count(*)::int` }).from(messages).where(own),
    helpfulnessFor(id),
  ]);
  return {
    author: toAuthor(a),
    firstSeen: a.firstSeen.toISOString(),
    lastSeen: a.lastSeen.toISOString(),
    messageCount: count?.n ?? 0,
    messages: msgs,
    riskEvents: events.map((e) => ({ at: e.createdAt.toISOString(), delta: e.delta, labels: e.labels, messageId: e.messageId })),
    actions: actions.map(toModAction),
    helpfulness,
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
    threadUrl: discordUrl(t.discordThreadId),
    answerState: t.answerState,
    scamTargeted: Boolean(scamTargeted),
    engineer: t.engineerRequestedAt
      ? {
          requestedAt: t.engineerRequestedAt.toISOString(),
          details: t.engineerDetails,
          project: t.engineerProject,
          threadUrl: discordUrl(t.discordThreadId),
        }
      : null,
    selfServe: t.selfServe ? { state: t.selfServe as "offered" | "solved" | "escalated", help: t.helpOffered ?? null } : null,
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
    requestedBy: m.requestedByName,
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
        (select count(*)::int from messages where created_at > now() - interval '1 hour' and deleted_at is null and parent_channel_id is null) as last_hour,
        (select count(*)::int from messages where created_at > now() - interval '10 minutes' and deleted_at is null and parent_channel_id is null) as last_10m,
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

// ---------------------------------------------------------------------------
// Helpers: the positive half of Bad actors. Computed on read from
// ticket_replies (no stored score), which is fine while there are thousands of
// checked answers, not millions. See docs/decisions.md.

const helperPoints = sql.raw(
  `case r.verdict ${Object.entries(HELPER_POINTS)
    .map(([v, p]) => `when '${v}' then ${p}`)
    .join(" ")} else 0 end`,
);
const helperDecay = sql.raw(`power(0.5, extract(epoch from now() - m.created_at) / 86400 / ${HELPER_HALF_LIFE_DAYS})`);
const helperWindow = sql.raw(`r.checked_at is not null and m.created_at > now() - interval '${HELPER_WINDOW_DAYS} days'`);

type HelperRow = { author_id: string; score: number; correct: number; partial: number; incorrect: number; unsure: number; last_at: Date };

async function helperRows(authorId: string | null): Promise<HelperRow[]> {
  const result = await db.execute<HelperRow>(sql`
    select m.author_id,
      coalesce(sum(${helperPoints} * ${helperDecay}), 0)::float as score,
      count(*) filter (where r.verdict = 'correct')::int as correct,
      count(*) filter (where r.verdict = 'partial')::int as partial,
      count(*) filter (where r.verdict = 'incorrect')::int as incorrect,
      count(*) filter (where r.verdict = 'unsure')::int as unsure,
      max(m.created_at) as last_at
    from ticket_replies r join messages m on m.id = r.message_id
    where ${helperWindow} and r.verdict in ('correct', 'partial', 'incorrect', 'unsure')
      ${authorId ? sql`and m.author_id = ${authorId}` : sql``}
    group by m.author_id`);
  return result.rows;
}

const counts = (r: HelperRow | undefined): HelpfulnessCounts => ({
  score: Math.round((r?.score ?? 0) * 10) / 10,
  correct: r?.correct ?? 0,
  partial: r?.partial ?? 0,
  incorrect: r?.incorrect ?? 0,
  unsure: r?.unsure ?? 0,
});

const isSuggested = (c: HelpfulnessCounts) => c.score >= HELPER_THRESHOLD && c.correct >= HELPER_MIN_CORRECT;

/** People whose checked answers add up to a positive score, best first. */
export async function helpers(): Promise<HelperDTO[]> {
  const rows = (await helperRows(null)).filter((r) => r.score > 0);
  if (!rows.length) return [];
  const ids = rows.map((r) => r.author_id);
  const [people, grants] = await Promise.all([
    db.select().from(authors).where(inArray(authors.id, ids)),
    db.select().from(modActions).where(and(eq(modActions.type, "grant_role"), inArray(modActions.targetAuthorId, ids))).orderBy(desc(modActions.id)),
  ]);
  const byId = new Map(people.map((a) => [a.id, a]));
  return rows
    .flatMap((r) => {
      const a = byId.get(r.author_id);
      if (!a) return [];
      const c = counts(r);
      const grant = grants.find((g) => g.targetAuthorId === r.author_id);
      return [{ ...c, author: toAuthor(a), lastAnswerAt: new Date(r.last_at).toISOString(), suggested: isSuggested(c), roleAction: grant ? toModAction(grant) : null }];
    })
    .sort((x, y) => y.score - x.score)
    .slice(0, 50);
}

/** One person's checked answers, for their profile. */
export async function helpfulnessFor(authorId: string): Promise<HelpfulnessDTO> {
  const [[row], replies] = await Promise.all([
    helperRows(authorId),
    db
      .select({ r: ticketReplies, title: tickets.title })
      .from(ticketReplies)
      .innerJoin(messages, eq(messages.id, ticketReplies.messageId))
      .leftJoin(tickets, eq(tickets.id, ticketReplies.ticketId))
      .where(and(eq(messages.authorId, authorId), sql`${ticketReplies.checkedAt} is not null`))
      .orderBy(desc(messages.createdAt))
      .limit(20),
  ]);
  const msgs = new Map((await messagesByIds(replies.map((x) => x.r.messageId))).map((m) => [m.id, m]));
  return {
    ...counts(row),
    answers: replies.flatMap(({ r, title }) => {
      const message = msgs.get(r.messageId);
      return message ? [{ verdict: r.verdict, explanation: r.explanation, ticketId: r.ticketId, ticketTitle: title, message }] : [];
    }),
  };
}

// ---------------------------------------------------------------------------
// Trends: repeat issues over weeks, the long-term counterpart to incident
// detection (3+ reports in 10 minutes). Grouped by category, with the words
// that keep coming up in titles as a hint at the specific problem.

const STOPWORDS = new Set(
  "a an and are as at be by can cant do does for from get getting how i in into is it its my not of on or the to with when where why what after before wont doesnt app service question issue problem error help".split(" "),
);
const DAY = 86_400_000;
const WEEK = 7 * DAY;

export async function trends(): Promise<TrendDTO[]> {
  const now = Date.now();
  const rows = await db
    .select({ id: tickets.id, title: tickets.title, category: tickets.category, createdAt: tickets.createdAt })
    .from(tickets)
    .where(and(gt(tickets.createdAt, new Date(now - 120 * DAY)), sql`${tickets.status} <> 'dismissed'`))
    .orderBy(desc(tickets.createdAt));
  const windowStart = now - RECURRING_WINDOW_DAYS * DAY;
  const byCategory = new Map<string, typeof rows>();
  for (const r of rows) byCategory.set(r.category, [...(byCategory.get(r.category) ?? []), r]);
  const time = (t: { createdAt: Date }) => t.createdAt.getTime();

  const out: TrendDTO[] = [];
  for (const [category, list] of byCategory) {
    const inWindow = list.filter((t) => time(t) > windowStart);
    const weekly = Array.from({ length: 8 }, (_, i) => {
      const end = now - (7 - i) * WEEK;
      return list.filter((t) => time(t) > end - WEEK && time(t) <= end).length;
    });
    if (!weekly.some(Boolean)) continue;

    const termCounts = new Map<string, number>();
    for (const t of inWindow) {
      const words = new Set(t.title.toLowerCase().match(/[a-z0-9_.$-]{3,}/g) ?? []);
      for (const w of words) if (!STOPWORDS.has(w)) termCounts.set(w, (termCounts.get(w) ?? 0) + 1);
    }
    const terms = [...termCounts]
      .filter(([, n]) => n >= 2)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([term, count]) => ({ term, count }));

    const threshold = recurringThreshold(category);
    out.push({
      category,
      count: inWindow.length,
      threshold,
      recurring: inWindow.length >= threshold,
      weekly,
      terms,
      examples: list.slice(0, 5).map((t) => ({ id: t.id, title: t.title, createdAt: t.createdAt.toISOString() })),
    });
  }
  return out.sort((a, b) => Number(b.recurring) - Number(a.recurring) || b.count - a.count);
}

// ---------------------------------------------------------------------------
// IOPS: "the IOPS between human interactions" (Support Engineering is
// Engineering) as numbers. A human response is the earliest of a community
// answer linked to the ticket or a staff thread opened on it. Replies inside
// ticket threads are stored (messages.parent_channel_id) but not counted here
// yet, so this undercounts staff work.

export const IOPS_WINDOW_DAYS = 7;

export async function iops(): Promise<IopsDTO> {
  const window = sql.raw(`interval '${IOPS_WINDOW_DAYS} days'`);
  const [row] = (
    await db.execute<{ opened: number; median_min: number | null; within_hour: number; responded: number; answers: number; wrong: number; resolved: number }>(sql`
      with opened as (
        select t.id, t.created_at,
          (select min(x) from (
             select min(m.created_at) as x from ticket_replies r join messages m on m.id = r.message_id where r.ticket_id = t.id and m.created_at >= t.created_at
             union all
             select min(a.completed_at) from mod_actions a where a.ticket_id = t.id and a.type = 'open_thread' and a.status = 'done'
           ) s) as first_response
        from tickets t
        where t.created_at > now() - ${window} and t.status <> 'dismissed'
      )
      select
        (select count(*)::int from opened) as opened,
        (select percentile_cont(0.5) within group (order by extract(epoch from first_response - created_at) / 60)::float from opened where first_response is not null) as median_min,
        (select count(*)::int from opened where first_response is not null and first_response <= created_at + interval '1 hour') as within_hour,
        (select count(*)::int from opened where first_response is not null) as responded,
        (select count(*)::int from ticket_replies r join messages m on m.id = r.message_id where m.created_at > now() - ${window} and r.verdict in ('correct','partial','incorrect','unsure')) as answers,
        (select count(*)::int from ticket_replies r join messages m on m.id = r.message_id where m.created_at > now() - ${window} and r.verdict = 'incorrect') as wrong,
        (select count(*)::int from tickets where status = 'resolved' and updated_at > now() - ${window}) as resolved`)
  ).rows;
  const r = row!;
  const round1 = (n: number) => Math.round(n * 10) / 10;
  return {
    windowDays: IOPS_WINDOW_DAYS,
    ticketsOpened: r.opened,
    medianFirstReplyMinutes: r.median_min == null ? null : Math.round(r.median_min),
    repliedWithinHour: r.opened ? r.within_hour / r.opened : null,
    answersPerDay: round1(r.answers / IOPS_WINDOW_DAYS),
    wrongAnswerShare: r.answers ? r.wrong / r.answers : null,
    resolvedPerDay: round1(r.resolved / IOPS_WINDOW_DAYS),
  };
}
