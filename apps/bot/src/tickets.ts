import {
  emit,
  PRIORITIES,
  schema,
  type Tx,
  type TicketStatus,
} from "@radar/shared";
import { and, desc, eq, gt, inArray, ne, sql } from "drizzle-orm";
import type { Classification } from "./classify.js";

const { tickets, incidents } = schema;

/** Follow-ups from the same author on the same category within this window join the existing ticket. */
const MERGE_WINDOW_MS = 2 * 3_600_000;
/** This many distinct people reporting the same category within the window is a probable incident. */
const INCIDENT_AUTHORS = 3;
const INCIDENT_WINDOW_MS = 10 * 60_000;
const INCIDENT_CATEGORIES = new Set(["deploy", "build", "networking", "database", "billing", "account"]);
/**
 * One outage gets reported several ways ("502 after deploy", "build stuck",
 * "domain not resolving"), so these categories count together. The incident
 * is named after the category that triggered it.
 */
const INCIDENT_FAMILY: Record<string, string[]> = {
  deploy: ["deploy", "build", "networking"],
  build: ["deploy", "build", "networking"],
  networking: ["deploy", "build", "networking"],
};

const maxPriority = (a: string, b: string) =>
  PRIORITIES.indexOf(a as (typeof PRIORITIES)[number]) >= PRIORITIES.indexOf(b as (typeof PRIORITIES)[number]) ? a : b;

/**
 * Create or extend a suggested ticket. Callers hold a per-author advisory lock
 * so two messages from the same person can't race into duplicate tickets.
 */
export async function upsertTicket(
  tx: Tx,
  msg: { id: number; authorId: string; channelId: string },
  suggestion: NonNullable<Classification["ticket"]>,
): Promise<{ ticketId: number; created: boolean }> {
  const active: TicketStatus[] = ["suggested", "open"];
  const [existing] = await tx
    .select()
    .from(tickets)
    .where(
      and(
        eq(tickets.authorId, msg.authorId),
        eq(tickets.category, suggestion.category),
        inArray(tickets.status, active),
        gt(tickets.updatedAt, new Date(Date.now() - MERGE_WINDOW_MS)),
      ),
    )
    .orderBy(desc(tickets.updatedAt))
    .limit(1);

  if (existing) {
    await tx
      .update(tickets)
      .set({
        priority: maxPriority(existing.priority, suggestion.priority),
        messageIds: existing.messageIds.includes(msg.id) ? existing.messageIds : [...existing.messageIds, msg.id],
        updatedAt: new Date(),
      })
      .where(eq(tickets.id, existing.id));
    await emit("ticket.changed", existing.id, tx);
    return { ticketId: existing.id, created: false };
  }

  const [row] = await tx
    .insert(tickets)
    .values({
      title: suggestion.title,
      category: suggestion.category,
      priority: suggestion.priority,
      summary: suggestion.summary,
      authorId: msg.authorId,
      channelId: msg.channelId,
      messageIds: [msg.id],
    })
    .returning({ id: tickets.id });
  await emit("ticket.changed", row!.id, tx);
  await detectIncident(tx, suggestion.category);
  return { ticketId: row!.id, created: true };
}

/**
 * One angry user is a ticket; three different users hitting the same thing
 * within minutes is probably an outage, and support should know before the
 * fourth report lands.
 */
async function detectIncident(tx: Tx, category: string): Promise<void> {
  if (!INCIDENT_CATEGORIES.has(category)) return;
  // Serialize incident creation per category.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"incident:" + (INCIDENT_FAMILY[category]?.[0] ?? category)}))`);

  const recent = await tx
    .select({ id: tickets.id, authorId: tickets.authorId })
    .from(tickets)
    .where(
      and(
        inArray(tickets.category, INCIDENT_FAMILY[category] ?? [category]),
        ne(tickets.status, "dismissed"),
        gt(tickets.createdAt, new Date(Date.now() - INCIDENT_WINDOW_MS)),
      ),
    );
  const authorCount = new Set(recent.map((t) => t.authorId)).size;
  if (authorCount < INCIDENT_AUTHORS) return;

  const ticketIds = recent.map((t) => t.id);
  const [active] = await tx
    .select()
    .from(incidents)
    .where(and(inArray(incidents.category, INCIDENT_FAMILY[category] ?? [category]), eq(incidents.status, "active")))
    .limit(1);

  if (active) {
    const merged = [...new Set([...active.ticketIds, ...ticketIds])];
    await tx
      .update(incidents)
      .set({ ticketIds: merged, authorCount: Math.max(active.authorCount, authorCount), updatedAt: new Date() })
      .where(eq(incidents.id, active.id));
    await emit("incident.changed", active.id, tx);
  } else {
    const [row] = await tx.insert(incidents).values({ category, ticketIds, authorCount }).returning({ id: incidents.id });
    await emit("incident.changed", row!.id, tx);
  }
}

export type EngineerRequest = {
  authorId: string;
  channelId: string;
  title: string;
  category: string;
  priority: string;
  details: string;
  project: string | null;
  /** The member's private thread, stored as the ticket's Discord thread. */
  userThreadId: string | null;
  /** Earlier versions also opened a staff thread; null now. */
  staffThreadId: string | null;
};

/**
 * Record a /engineer request as a ticket so it shows on the dashboard (and,
 * for urgent/high, in Linear). Merges into the member's active ticket in the
 * same category, like a follow-up message would, so a question that escalates
 * to /engineer stays one ticket. Takes the same per-author lock as the
 * analyzer, so it can't race a message from the same person into a duplicate.
 */
export async function upsertEngineerTicket(tx: Tx, req: EngineerRequest): Promise<{ ticketId: number; created: boolean }> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"author:" + req.authorId}))`);
  const engineer = {
    engineerRequestedAt: new Date(),
    engineerDetails: req.details,
    engineerProject: req.project,
    engineerStaffThreadId: req.staffThreadId,
  };
  const [existing] = await tx
    .select()
    .from(tickets)
    .where(
      and(
        eq(tickets.authorId, req.authorId),
        eq(tickets.category, req.category),
        inArray(tickets.status, ["suggested", "open"]),
        gt(tickets.updatedAt, new Date(Date.now() - MERGE_WINDOW_MS)),
      ),
    )
    .orderBy(desc(tickets.updatedAt))
    .limit(1);

  if (existing) {
    const thread = existing.discordThreadId ?? req.userThreadId;
    await tx
      .update(tickets)
      .set({ ...engineer, priority: maxPriority(existing.priority, req.priority), discordThreadId: thread, status: thread ? "open" : existing.status, updatedAt: new Date() })
      .where(eq(tickets.id, existing.id));
    await emit("ticket.changed", existing.id, tx);
    return { ticketId: existing.id, created: false };
  }

  const [row] = await tx
    .insert(tickets)
    .values({
      ...engineer,
      title: req.title,
      category: req.category,
      priority: req.priority,
      summary: req.details,
      authorId: req.authorId,
      channelId: req.channelId,
      messageIds: [],
      discordThreadId: req.userThreadId,
      status: req.userThreadId ? "open" : "suggested",
    })
    .returning({ id: tickets.id });
  await emit("ticket.changed", row!.id, tx);
  await detectIncident(tx, req.category);
  return { ticketId: row!.id, created: true };
}

/**
 * Record a /ticket request. Always a new ticket: the member asked for one
 * explicitly. It starts `suggested` and becomes `open` once its public thread
 * exists (attachTicketThread). No source message, so messageIds is empty.
 */
export async function createRequestTicket(
  tx: Tx,
  req: { authorId: string; channelId: string; title: string; category: string; priority: string; summary: string },
): Promise<number> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"author:" + req.authorId}))`);
  const [row] = await tx
    .insert(tickets)
    .values({ ...req, messageIds: [] })
    .returning({ id: tickets.id });
  await emit("ticket.changed", row!.id, tx);
  await detectIncident(tx, req.category);
  return row!.id;
}

export async function attachTicketThread(tx: Tx, ticketId: number, threadId: string): Promise<void> {
  await tx.update(tickets).set({ discordThreadId: threadId, status: "open", updatedAt: new Date() }).where(eq(tickets.id, ticketId));
  await emit("ticket.changed", ticketId, tx);
}
