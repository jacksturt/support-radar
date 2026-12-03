import { serve } from "@hono/node-server";
import { BudgetExceededError, db, emit, HELPER_ROLE, liveIntegrations, MOD_MESSAGE_MAX, optionalEnv, pool, schema, SCENARIOS } from "@radar/shared";
import type { SnapshotDTO } from "@radar/shared/dto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { freshen, suggestPoints } from "./assist.js";
import { discordLoginConfigured, moderatorFrom, mountAuth, requireModerator, type AuthEnv } from "./auth.js";
import { linearLinkFor, linearLoginConfigured, mountLinearAuth } from "./linear-auth.js";
import { createIssueNow, handleWebhook, linearEnabled, startLinearSync, verifyWebhook } from "./linear.js";
import {
  activeIncidents,
  channelList,
  channelMessages,
  helpers,
  isThreadChannel,
  iops,
  latestSimRun,
  messageHistory,
  messagesByIds,
  orgList,
  recentModActions,
  authorProfile,
  scamMessagesFor,
  riskyAuthors,
  stats,
  ticketById,
  ticketList,
  ticketRepliesFor,
  trends,
} from "./hydrate.js";
import { clientCount, startHub, subscribe } from "./stream.js";

const { tickets, incidents, modActions, simRuns, events } = schema;

const app = new Hono<AuthEnv>();
const origins = optionalEnv("CORS_ORIGINS", "http://localhost:5173").split(",").map((s) => s.trim());

app.use("*", logger((line) => (line.includes("/api/stream") ? undefined : console.log(line))));
app.use("/api/*", cors({ origin: origins.includes("*") ? "*" : origins, allowHeaders: ["Authorization", "Content-Type"] }));

app.onError((err, c) => {
  if (err instanceof BudgetExceededError) return c.json({ error: err.message }, 429);
  if (err instanceof z.ZodError) return c.json({ error: "invalid request", issues: err.issues }, 400);
  if ("getResponse" in err) return (err as unknown as { getResponse: () => Response }).getResponse();
  console.error("[api]", err);
  return c.json({ error: err.message || "internal error" }, 500);
});

app.get("/healthz", async (c) => {
  await pool.query("select 1");
  return c.json({ ok: true, sseClients: clientCount() });
});

// ---------- read API (public) ----------

app.get("/api/snapshot", async (c) => {
  const [last] = await db.select({ id: events.id }).from(events).orderBy(desc(events.id)).limit(1);
  const body: SnapshotDTO = {
    lastEventId: last?.id ?? 0,
    channels: await channelList(),
    stats: await stats(),
    incidents: await activeIncidents(),
    scenarios: SCENARIOS.map(({ id, name, description }) => ({ id, name, description })),
  };
  return c.json(body);
});

app.get("/api/stream", (c) => {
  const header = c.req.header("Last-Event-ID") ?? c.req.query("since");
  const since = header && /^\d+$/.test(header) ? Number(header) : null;
  return streamSSE(c, async (stream) => {
    const unsubscribe = await subscribe(since, (msg) => {
      void stream.writeSSE({ id: String(msg.id), event: msg.event, data: JSON.stringify(msg.data) });
    });
    // Every 20s: keeps proxies from dropping an idle connection, and lets the
    // browser notice a dead one (it reconnects after 45s of silence). A named
    // event, not a comment, so page code sees it; no id, so it doesn't move the
    // client's Last-Event-ID.
    const ping = setInterval(() => void stream.writeSSE({ event: "ping", data: "" }), 20_000);
    await new Promise<void>((resolve) => stream.onAbort(resolve));
    clearInterval(ping);
    unsubscribe();
  });
});

app.get("/api/messages", async (c) => {
  const q = z
    .object({ channel: z.string(), before: z.coerce.number().optional(), limit: z.coerce.number().min(1).max(200).default(50) })
    .parse(c.req.query());
  // A ticket's Discord thread can be a private conversation: moderators only (the drawer's Thread section).
  if (await isThreadChannel(q.channel)) {
    const token = c.req.header("Authorization")?.match(/^Bearer (.+)$/)?.[1];
    if (!token || !moderatorFrom(token)) return c.json({ error: "Sign in as a moderator to read ticket threads." }, 401);
  }
  return c.json(await channelMessages(q.channel, q.before ?? null, q.limit));
});

app.get("/api/channels", async (c) => c.json(await channelList()));
app.get("/api/stats", async (c) => c.json(await stats()));
app.get("/api/authors/risky", async (c) => c.json(await riskyAuthors()));
app.get("/api/authors/helpers", async (c) => c.json(await helpers()));
app.get("/api/orgs", async (c) => c.json(await orgList()));
app.get("/api/trends", async (c) => c.json(await trends()));
app.get("/api/iops", async (c) => c.json(await iops()));
app.get("/api/authors/:id/profile", async (c) => {
  const profile = await authorProfile(c.req.param("id"));
  return profile ? c.json(profile) : c.json({ error: "not found" }, 404);
});
app.get("/api/incidents", async (c) => c.json(await activeIncidents()));
app.get("/api/mod-actions", async (c) => c.json(await recentModActions()));
app.get("/api/sim/latest", async (c) => c.json(await latestSimRun()));

app.get("/api/tickets", async (c) => {
  const statuses = (c.req.query("status") ?? "suggested,open").split(",").filter(Boolean);
  return c.json(await ticketList(statuses));
});

app.get("/api/tickets/:id", async (c) => {
  const ticket = await ticketById(Number(c.req.param("id")));
  if (!ticket) return c.json({ error: "not found" }, 404);
  const [messages, replies, scams] = await Promise.all([messagesByIds(ticket.messageIds), ticketRepliesFor(ticket.id), ticket.scamTargeted ? scamMessagesFor(ticket.id) : []]);
  return c.json({ ticket, messages, replies, scams });
});

// ---------- Linear webhook (signed by Linear, not ADMIN_TOKEN) ----------

app.post("/webhooks/linear", async (c) => {
  const raw = await c.req.text();
  if (!verifyWebhook(raw, c.req.header("linear-signature"))) return c.json({ error: "invalid signature" }, 401);
  const result = await handleWebhook(JSON.parse(raw));
  if (result !== "ignored") console.log(`[linear] webhook: ${result}`);
  return c.json({ ok: true });
});

// ---------- moderator actions (Sign in with Discord, or ADMIN_TOKEN: auth.ts) ----------

mountAuth(app);
mountLinearAuth(app);
const admin = requireModerator;

/** What this environment offers: Discord sign-in, Connect Linear, and Linear issues at all. */
app.get("/api/auth/config", (c) => c.json({ discord: discordLoginConfigured(), linearLogin: linearLoginConfigured(), linear: linearEnabled && liveIntegrations() }));

app.post("/api/admin/check", admin, async (c) => {
  const moderator = c.get("moderator");
  const link = moderator.via === "discord" ? await linearLinkFor(moderator.id) : null;
  return c.json({ ok: true, moderator: { ...moderator, linear: link ? { name: link.linearName } : null } });
});

// Create the ticket's Linear issue now (any priority), assigned to the moderator if they connected Linear.
app.post("/api/tickets/:id/linear", admin, async (c) => {
  const moderator = c.get("moderator");
  const link = moderator.via === "discord" ? await linearLinkFor(moderator.id) : null;
  const result = await createIssueNow(Number(c.req.param("id")), { assigneeId: link?.linearUserId ?? null, requestedBy: moderator.name });
  if (!result.ok) return c.json({ error: result.error }, 409);
  return c.json({ ...result, assignee: result.assigned ? link!.linearName : null }, 201);
});

// Edit history reveals deleted text, so it's behind the moderator token.
app.get("/api/messages/:id/history", admin, async (c) => {
  const history = await messageHistory(Number(c.req.param("id")));
  return history ? c.json(history) : c.json({ error: "not found" }, 404);
});

/** Queue an action for the bot, recording which moderator asked. */
async function requestModAction(c: Context<AuthEnv>, values: typeof modActions.$inferInsert) {
  const mod = c.get("moderator");
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(modActions).values({ ...values, requestedBy: mod.id, requestedByName: mod.name }).returning();
    await emit("mod_action.requested", row!.id, tx);
    return row!;
  });
}

app.post("/api/tickets/:id/open-thread", admin, async (c) => {
  const id = Number(c.req.param("id"));
  const ticket = await db.query.tickets.findFirst({ columns: { discordThreadId: true }, where: (t, { eq }) => eq(t.id, id) });
  if (ticket?.discordThreadId) {
    // The thread exists: the dashboard sends this on every click of its link, so the bot adds
    // the moderator if they aren't in it yet. Only a Discord sign-in has an account to add.
    // A join_thread row stays out of Audit unless the bot added them (or failed to).
    if (!/^\d{17,20}$/.test(c.get("moderator").id)) return c.json({ joined: false, reason: "not signed in with Discord" }, 202);
    return c.json(await requestModAction(c, { type: "join_thread", ticketId: id }), 202);
  }
  return c.json(await requestModAction(c, { type: "open_thread", ticketId: id }), 202);
});

app.post("/api/tickets/:id/status", admin, async (c) => {
  const id = Number(c.req.param("id"));
  const { status } = z.object({ status: z.enum(["dismissed", "resolved", "suggested"]) }).parse(await c.req.json());
  await db.transaction(async (tx) => {
    await tx.update(tickets).set({ status, updatedAt: new Date() }).where(eq(tickets.id, id));
    await emit("ticket.changed", id, tx);
  });
  return c.json(await ticketById(id));
});

// Member actions take an optional message: the bot DMs it to them and uses it as the reason in Discord's audit log.
const memberMessage = z.string().trim().max(MOD_MESSAGE_MAX).optional().transform((m) => m || undefined);

app.post("/api/authors/:id/timeout", admin, async (c) => {
  // Discord allows timeouts up to 28 days.
  const body = z.object({ minutes: z.number().int().min(1).max(40_320).default(10), message: memberMessage }).parse(await c.req.json().catch(() => ({})));
  return c.json(await requestModAction(c, { type: "timeout", targetAuthorId: c.req.param("id"), params: body }), 202);
});

app.post("/api/authors/:id/ban", admin, async (c) => {
  const body = z.object({ message: memberMessage }).parse(await c.req.json().catch(() => ({})));
  return c.json(await requestModAction(c, { type: "ban", targetAuthorId: c.req.param("id"), params: body }), 202);
});

// Tag a member with their customer organisation (a stand-in for linking Discord
// to Railway teams). Emits author.changed so open tickets pick it up live.
app.post("/api/authors/:id/org", admin, async (c) => {
  const { org: typed } = z.object({ org: z.string().trim().max(80).nullable().transform((o) => o || null) }).parse(await c.req.json());
  const id = c.req.param("id");
  let org = typed;
  await db.transaction(async (tx) => {
    // Reuse an existing org's spelling ("acme rockets" → "Acme Rockets") so case
    // never splits one org in two. Other members only, so a lone member can respell theirs.
    if (typed) {
      const [same] = await tx
        .select({ org: schema.authors.org })
        .from(schema.authors)
        .where(sql`lower(${schema.authors.org}) = lower(${typed}) and ${schema.authors.id} <> ${id}`)
        .limit(1);
      if (same?.org) org = same.org;
    }
    const [row] = await tx.update(schema.authors).set({ org }).where(eq(schema.authors.id, id)).returning({ id: schema.authors.id });
    if (!row) throw new HTTPException(404, { message: "no such member" });
    await emit("author.changed", id, tx);
    // Tickets carry their author, so re-send this member's active tickets too.
    const active = await tx.select({ id: tickets.id }).from(tickets).where(and(eq(tickets.authorId, id), inArray(tickets.status, ["suggested", "open"])));
    for (const t of active) await emit("ticket.changed", t.id, tx);
  });
  return c.json({ id, org });
});

// Suggest-only: the dashboard flags likely Helpers, a moderator decides.
app.post("/api/authors/:id/helper-role", admin, async (c) => {
  const body = z.object({ message: memberMessage }).parse(await c.req.json().catch(() => ({})));
  return c.json(await requestModAction(c, { type: "grant_role", targetAuthorId: c.req.param("id"), params: { role: HELPER_ROLE, ...body } }), 202);
});

app.post("/api/incidents/:id/resolve", admin, async (c) => {
  const id = Number(c.req.param("id"));
  await db.transaction(async (tx) => {
    await tx.update(incidents).set({ status: "resolved", resolvedAt: new Date(), updatedAt: new Date() }).where(eq(incidents.id, id));
    await emit("incident.changed", id, tx);
  });
  return c.json({ ok: true });
});

app.post("/api/sim/run", admin, async (c) => {
  const { scenario } = z.object({ scenario: z.enum(SCENARIOS.map((s) => s.id) as [string, ...string[]]) }).parse(await c.req.json());
  const busy = await db.select({ id: simRuns.id }).from(simRuns).where(inArray(simRuns.status, ["pending", "running"])).limit(1);
  if (busy.length) return c.json({ error: "a scenario is already running" }, 409);
  const total = SCENARIOS.find((s) => s.id === scenario)!.steps.length;
  const run = await db.transaction(async (tx) => {
    const [row] = await tx.insert(simRuns).values({ scenario, total }).returning();
    await emit("sim.requested", row!.id, tx);
    return row!;
  });
  return c.json(run, 202);
});

app.post("/api/tickets/:id/assist/points", admin, async (c) => c.json(await suggestPoints(Number(c.req.param("id")))));

app.post("/api/tickets/:id/assist/freshen", admin, async (c) => {
  const { draft } = z.object({ draft: z.string().min(1).max(4000) }).parse(await c.req.json());
  return c.json(await freshen(Number(c.req.param("id")), draft));
});

// ---------- boot ----------

startHub();
startLinearSync();
// Stale-but-harmless sims from a crashed simulator shouldn't block new runs forever.
await db.execute(sql`update sim_runs set status = 'failed', error = 'abandoned' where status in ('pending','running') and created_at < now() - interval '15 minutes'`);

const port = Number(process.env.PORT ?? 8787);
serve({ fetch: app.fetch, port }, () => console.log(`[api] listening on :${port}`));
