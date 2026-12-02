// Linear sync. Urgent and high tickets get a Linear issue automatically, and
// the two stay in step:
//   ticket created/upgraded to urgent|high -> issueCreate (category label, priority, source messages), unassigned
//   moderator clicks "Create Linear issue"  -> issueCreate now, any priority, assigned to them if they connected Linear
//   follow-up merged into the ticket       -> commentCreate with the new messages
//   ticket resolved / dismissed / reopened -> issue moved to Done / Canceled / Todo
//   issue moved in Linear (webhook)        -> ticket resolved / dismissed / reopened
//
// Every API replica listens for ticket.changed, so each step starts with an
// atomic claim in Postgres (a conditional UPDATE): exactly one replica does
// the Linear call. linear_state_type records the issue's last known state, which
// is also what stops the webhook and the outbound sync from ping-ponging.
//
// Disabled unless LINEAR_API_KEY and LINEAR_TEAM_KEY are set.
import { createHmac, timingSafeEqual } from "node:crypto";
import { db, emit, listen, liveIntegrations, optionalEnv, railwayEnvironment, schema } from "@radar/shared";
import { and, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";

const { tickets, messages, authors } = schema;

const API_KEY = optionalEnv("LINEAR_API_KEY");
const TEAM_KEY = optionalEnv("LINEAR_TEAM_KEY");
const WEBHOOK_SECRET = optionalEnv("LINEAR_WEBHOOK_SECRET");
const GUILD_ID = optionalEnv("GUILD_ID");
const DASHBOARD_URL = optionalEnv("CORS_ORIGINS").split(",")[0]?.trim() ?? "";
export const linearEnabled = Boolean(API_KEY && TEAM_KEY);

/** Only these priorities get an issue; every question is a ticket, so syncing all of them would flood Linear. */
const SYNCED_PRIORITIES = ["urgent", "high"];
const LINEAR_PRIORITY: Record<string, number> = { urgent: 1, high: 2, medium: 3, low: 4 };
/** Startup sweep only looks back this far, so enabling the integration doesn't import weeks of old tickets. */
const SWEEP_WINDOW = sql`now() - interval '24 hours'`;

type Team = { id: string; states: { id: string; type: string; position: number }[]; labels: Map<string, string> };
let team: Team | null = null;

async function gql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const res = await fetch("https://api.linear.app/graphql", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: API_KEY },
    body: JSON.stringify({ query, variables }),
  });
  const body = (await res.json()) as { data?: T; errors?: { message: string }[] };
  if (!res.ok || body.errors?.length) throw new Error(`Linear: ${body.errors?.map((e) => e.message).join("; ") ?? res.status}`);
  return body.data!;
}

async function getTeam(): Promise<Team> {
  if (team) return team;
  const data = await gql<{ teams: { nodes: { id: string; states: { nodes: Team["states"] }; labels: { nodes: { id: string; name: string }[] } }[] } }>(
    `query($key: String!) { teams(filter: { key: { eq: $key } }) { nodes { id states { nodes { id type position } } labels { nodes { id name } } } } }`,
    { key: TEAM_KEY },
  );
  const t = data.teams.nodes[0];
  if (!t) throw new Error(`Linear team "${TEAM_KEY}" not found`);
  team = { id: t.id, states: t.states.nodes, labels: new Map(t.labels.nodes.map((l) => [l.name.toLowerCase(), l.id])) };
  return team;
}

async function labelId(name: string): Promise<string> {
  const t = await getTeam();
  const existing = t.labels.get(name.toLowerCase());
  if (existing) return existing;
  const data = await gql<{ issueLabelCreate: { issueLabel: { id: string } } }>(
    `mutation($input: IssueLabelCreateInput!) { issueLabelCreate(input: $input) { issueLabel { id } } }`,
    { input: { name, teamId: t.id } },
  );
  t.labels.set(name.toLowerCase(), data.issueLabelCreate.issueLabel.id);
  return data.issueLabelCreate.issueLabel.id;
}

/** The first workflow state of a type, in board order (e.g. "unstarted" -> Todo). */
async function stateId(type: string): Promise<string> {
  const states = (await getTeam()).states.filter((s) => s.type === type).sort((a, b) => a.position - b.position);
  if (!states[0]) throw new Error(`Linear team has no "${type}" state`);
  return states[0].id;
}

const discordLink = (channelId: string, discordId: string) => (GUILD_ID ? `https://discord.com/channels/${GUILD_ID}/${channelId}/${discordId}` : null);
const quote = (text: string) => text.split("\n").map((l) => `> ${l}`).join("\n");

async function messageBlock(ids: number[]): Promise<string> {
  if (!ids.length) return "";
  const rows = await db
    .select({ content: messages.content, channelId: messages.channelId, discordId: messages.discordId, createdAt: messages.createdAt, name: authors.displayName })
    .from(messages)
    .innerJoin(authors, eq(authors.id, messages.authorId))
    .where(inArray(messages.id, ids))
    .orderBy(messages.createdAt);
  return rows
    .map((m) => {
      const link = discordLink(m.channelId, m.discordId);
      return `**${m.name}** · ${m.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC${link ? ` · [Discord](${link})` : ""}\n${quote(m.content)}`;
    })
    .join("\n\n");
}

type Ticket = typeof tickets.$inferSelect;

type CreateOptions = { assigneeId?: string | null; requestedBy?: string };
export type CreateResult = { ok: true; identifier: string; url: string; assigned: boolean } | { ok: false; error: string };

async function createIssue(ticket: Ticket, opts: CreateOptions = {}): Promise<CreateResult> {
  // Claim: only one replica gets past this.
  const [claimed] = await db
    .update(tickets)
    .set({ linearStateType: "creating", linearClaimedAt: new Date() })
    .where(and(eq(tickets.id, ticket.id), isNull(tickets.linearIssueId), isNull(tickets.linearStateType)))
    .returning();
  if (!claimed) return { ok: false, error: "This ticket already has a Linear issue (or one is being created)." };
  try {
    const t = await getTeam();
    const [author] = await db.select({ name: authors.displayName }).from(authors).where(eq(authors.id, claimed.authorId));
    const description = [
      claimed.summary,
      "",
      `**Category:** ${claimed.category} · **Priority:** ${claimed.priority} · **Reported by:** ${author?.name ?? claimed.authorId} · Sturt's Station ticket #${claimed.id}`,
      DASHBOARD_URL ? `[Open in Sturt's Station](${DASHBOARD_URL}/#triage)` : "",
      "",
      ...(claimed.engineerRequestedAt
        ? [
            "### Asked for an engineer (/engineer)",
            quote(claimed.engineerDetails ?? claimed.summary),
            `**Project:** ${claimed.engineerProject || "not provided"}`,
            ...(GUILD_ID && claimed.discordThreadId ? [`[Member's private thread](https://discord.com/channels/${GUILD_ID}/${claimed.discordThreadId})`] : []),
            "",
          ]
        : []),
      ...(claimed.messageIds.length ? ["### From Discord", await messageBlock(claimed.messageIds)] : []),
      "",
      opts.requestedBy
        ? `_Created from Sturt's Station by ${opts.requestedBy}. Moving this issue to Done or Canceled resolves or dismisses the ticket._`
        : "_Created automatically by Sturt's Station. Moving this issue to Done or Canceled resolves or dismisses the ticket._",
    ].join("\n");
    const input = {
      teamId: t.id,
      title: claimed.title,
      description,
      priority: LINEAR_PRIORITY[claimed.priority] ?? 0,
      labelIds: [await labelId("sturts-station"), await labelId(claimed.category.replace("_", " "))],
      stateId: await stateId("unstarted"),
    };
    const create = (extra: Record<string, unknown>) =>
      gql<{ issueCreate: { issue: { id: string; identifier: string; url: string; state: { type: string } } } }>(
        `mutation($input: IssueCreateInput!) { issueCreate(input: $input) { issue { id identifier url state { type } } } }`,
        { input: { ...input, ...extra } },
      );
    // Assign to the moderator who asked. If Linear refuses (say they're not on
    // this team), still create the issue, unassigned, rather than lose it.
    let assigned = false;
    let data;
    if (opts.assigneeId) {
      try {
        data = await create({ assigneeId: opts.assigneeId });
        assigned = true;
      } catch (err) {
        console.error(`[linear] assigning ticket #${claimed.id} failed, creating unassigned:`, (err as Error).message);
      }
    }
    data ??= await create({});
    const issue = data.issueCreate.issue;
    await db.transaction(async (tx) => {
      await tx
        .update(tickets)
        .set({
          linearIssueId: issue.id,
          linearIdentifier: issue.identifier,
          linearUrl: issue.url,
          linearStateType: issue.state.type,
          linearSyncedMessages: claimed.messageIds.length,
          linearError: null,
        })
        .where(eq(tickets.id, claimed.id));
      await emit("ticket.changed", claimed.id, tx);
    });
    console.log(`[linear] ticket #${claimed.id} -> ${issue.identifier}${assigned ? " (assigned)" : ""}`);
    return { ok: true, identifier: issue.identifier, url: issue.url, assigned };
  } catch (err) {
    // Release the claim so a later change or the sweep retries.
    await db.update(tickets).set({ linearStateType: null, linearClaimedAt: null, linearError: (err as Error).message }).where(eq(tickets.id, claimed.id));
    console.error(`[linear] creating issue for ticket #${claimed.id} failed:`, (err as Error).message);
    return { ok: false, error: (err as Error).message };
  }
}

/** "Create Linear issue" from the dashboard: now, whatever the priority, assigned to the moderator if they linked Linear. */
export async function createIssueNow(ticketId: number, opts: CreateOptions): Promise<CreateResult> {
  if (!linearEnabled || !liveIntegrations()) return { ok: false, error: "Linear isn't connected in this environment." };
  const [ticket] = await db.select().from(tickets).where(eq(tickets.id, ticketId));
  if (!ticket) return { ok: false, error: "No such ticket." };
  return createIssue(ticket, opts);
}

async function commentNewMessages(ticket: Ticket): Promise<void> {
  const from = ticket.linearSyncedMessages;
  const to = ticket.messageIds.length;
  const [claimed] = await db
    .update(tickets)
    .set({ linearSyncedMessages: to })
    .where(and(eq(tickets.id, ticket.id), eq(tickets.linearSyncedMessages, from)))
    .returning({ id: tickets.id });
  if (!claimed) return;
  try {
    const body = `**Follow-up from Discord** (merged into ticket #${ticket.id})\n\n${await messageBlock(ticket.messageIds.slice(from))}`;
    await gql(`mutation($input: CommentCreateInput!) { commentCreate(input: $input) { success } }`, { input: { issueId: ticket.linearIssueId, body } });
  } catch (err) {
    await db.update(tickets).set({ linearSyncedMessages: from, linearError: (err as Error).message }).where(eq(tickets.id, ticket.id));
    console.error(`[linear] comment on ticket #${ticket.id} failed:`, (err as Error).message);
  }
}

const CLOSED_TYPES = ["completed", "canceled", "duplicate"];
/** The Linear state type a ticket's status calls for, or null if the issue's current state is fine as it is. */
function desiredStateType(status: string, current: string | null): string | null {
  if (status === "resolved") return current === "completed" ? null : "completed";
  if (status === "dismissed") return current === "canceled" || current === "duplicate" ? null : "canceled";
  // Reopened in the dashboard: only move the issue if it's currently closed.
  return current && CLOSED_TYPES.includes(current) ? "unstarted" : null;
}

async function syncState(ticket: Ticket): Promise<void> {
  const want = desiredStateType(ticket.status, ticket.linearStateType);
  if (!want) return;
  const [claimed] = await db
    .update(tickets)
    .set({ linearStateType: want })
    .where(and(eq(tickets.id, ticket.id), ticket.linearStateType ? eq(tickets.linearStateType, ticket.linearStateType) : isNull(tickets.linearStateType)))
    .returning({ id: tickets.id });
  if (!claimed) return;
  try {
    await gql(`mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success } }`, {
      id: ticket.linearIssueId,
      input: { stateId: await stateId(want) },
    });
    console.log(`[linear] ${ticket.linearIdentifier} -> ${want} (ticket #${ticket.id} ${ticket.status})`);
  } catch (err) {
    await db.update(tickets).set({ linearStateType: ticket.linearStateType, linearError: (err as Error).message }).where(eq(tickets.id, ticket.id));
    console.error(`[linear] moving ${ticket.linearIdentifier} failed:`, (err as Error).message);
  }
}

export async function syncTicket(id: number): Promise<void> {
  const [ticket] = await db.select().from(tickets).where(eq(tickets.id, id));
  if (!ticket) return;
  if (!ticket.linearIssueId) {
    const open = ticket.status === "suggested" || ticket.status === "open";
    if (open && SYNCED_PRIORITIES.includes(ticket.priority)) await createIssue(ticket);
    return;
  }
  if (ticket.messageIds.length > ticket.linearSyncedMessages) await commentNewMessages(ticket);
  await syncState(ticket);
}

/** Catch up on anything missed while no replica was listening, and free claims left by a crash. */
async function sweep(): Promise<void> {
  await db
    .update(tickets)
    .set({ linearStateType: null, linearClaimedAt: null })
    .where(and(eq(tickets.linearStateType, "creating"), isNull(tickets.linearIssueId), lt(tickets.linearClaimedAt, sql`now() - interval '2 minutes'`)));
  const due = await db
    .select({ id: tickets.id })
    .from(tickets)
    .where(
      or(
        and(isNull(tickets.linearIssueId), inArray(tickets.priority, SYNCED_PRIORITIES), inArray(tickets.status, ["suggested", "open"]), gt(tickets.createdAt, SWEEP_WINDOW)),
        and(sql`${tickets.linearIssueId} is not null`, gt(tickets.updatedAt, SWEEP_WINDOW)),
      ),
    );
  for (const { id } of due) await syncTicket(id);
}

export function startLinearSync(): void {
  if (!linearEnabled) {
    console.log("[linear] disabled (LINEAR_API_KEY / LINEAR_TEAM_KEY not set)");
    return;
  }
  if (!liveIntegrations()) {
    console.log(`[linear] off in the ${railwayEnvironment()} environment (previews don't file issues; LIVE_INTEGRATIONS=on overrides)`);
    return;
  }
  // One at a time per replica keeps Linear's rate limit and ordering simple.
  let chain = Promise.resolve();
  const enqueue = (fn: () => Promise<void>) => {
    chain = chain.then(fn).catch((err) => console.error("[linear]", err));
  };
  listen(
    (event) => {
      if (event.type === "ticket.changed") enqueue(() => syncTicket(Number(event.refId)));
    },
    { label: "linear", onReconnect: () => enqueue(sweep) },
  );
  enqueue(sweep);
  console.log(`[linear] syncing urgent/high tickets to team ${TEAM_KEY}`);
}

// ---------- webhook: Linear -> Sturt's Station ----------

/** Verify Linear's HMAC-SHA256 signature over the raw body and reject stale deliveries (replays). */
export function verifyWebhook(raw: string, signature: string | undefined): boolean {
  if (!WEBHOOK_SECRET || !signature) return false;
  const expected = createHmac("sha256", WEBHOOK_SECRET).update(raw).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  const ts = (JSON.parse(raw) as { webhookTimestamp?: number }).webhookTimestamp;
  return typeof ts === "number" && Math.abs(Date.now() - ts) < 5 * 60_000;
}

type IssueWebhook = { type: string; action: string; data: { id: string; stateId?: string; state?: { type?: string } } };

/** Apply an issue state change from Linear to its ticket. Returns a short description for the log. */
export async function handleWebhook(payload: IssueWebhook): Promise<string> {
  if (payload.type !== "Issue" || payload.action !== "update") return "ignored";
  const type = payload.data.state?.type ?? (await getTeam()).states.find((s) => s.id === payload.data.stateId)?.type;
  if (!type) return "no state";
  const [ticket] = await db.select().from(tickets).where(eq(tickets.linearIssueId, payload.data.id));
  if (!ticket) return "unknown issue";
  if (ticket.linearStateType === type) return "no change";

  let status = ticket.status;
  if (type === "completed") status = "resolved";
  else if (type === "canceled" || type === "duplicate") status = "dismissed";
  else if (ticket.status === "resolved" || ticket.status === "dismissed") status = ticket.discordThreadId ? "open" : "suggested";

  await db.transaction(async (tx) => {
    // Record the new state first, so the ticket.changed this emits doesn't push it straight back.
    await tx.update(tickets).set({ linearStateType: type, status, updatedAt: new Date() }).where(eq(tickets.id, ticket.id));
    await emit("ticket.changed", ticket.id, tx);
  });
  return `${ticket.linearIdentifier} ${type} -> ticket #${ticket.id} ${status}`;
}
