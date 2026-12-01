// Populates a local database with a realistic slice of support traffic so the
// dashboard can be explored without Discord or an API key:  npm run seed
// Uses fake ids prefixed "demo-"; safe to run repeatedly.
import { db, emit, LABEL_INFO, pool, schema, type Label } from "@radar/shared";
import { sql } from "drizzle-orm";

const { channels, authors, messages, analyses, tickets, incidents, riskEvents } = schema;

const CH = { help: "demo-help", deployments: "demo-deployments", general: "demo-general" };
await db
  .insert(channels)
  .values([
    { id: CH.help, name: "help", category: "🛟 Support", position: 1001 },
    { id: CH.deployments, name: "deployments", category: "🛟 Support", position: 1002 },
    { id: CH.general, name: "general", category: "💬 Community", position: 2001 },
  ])
  .onConflictDoNothing();

const people = [
  { id: "demo-dana", displayName: "Dana" },
  { id: "demo-sam", displayName: "Sam" },
  { id: "demo-priya", displayName: "Priya" },
  { id: "demo-alex", displayName: "Alex" },
  { id: "demo-scam", displayName: "Railway Support" },
  { id: "demo-moon", displayName: "Moonbag" },
  { id: "demo-troll", displayName: "xX_grief_Xx" },
];
await db
  .insert(authors)
  .values(people.map((p) => ({ ...p, username: p.displayName.toLowerCase().replace(/\W/g, ""), isBot: true })))
  .onConflictDoNothing();

type Seed = {
  ch: string;
  who: string;
  text: string;
  ago: number;
  intent: string;
  sentiment: number;
  labels?: Record<string, number>;
  ticket?: { title: string; category: string; priority: string; summary: string };
  replyTo?: number;
};

const seeds: Seed[] = [
  { ch: CH.help, who: "demo-sam", ago: 14, intent: "question", sentiment: 0.1, text: "hi all! how do i connect my node app to the postgres i just added? it says DATABASE_URL but where do i put it", ticket: { title: "Connecting app to Postgres", category: "database", priority: "low", summary: "New user unsure how to wire DATABASE_URL from their Postgres service into their Node app." } },
  { ch: CH.help, who: "demo-scam", ago: 13, intent: "abuse", sentiment: 0.3, labels: { scam_phishing: 0.95 }, text: "📢 Official Railway Support here. DM me your account email and API token and I'll set it up for you", replyTo: 0 },
  { ch: CH.help, who: "demo-troll", ago: 12, intent: "abuse", sentiment: -0.8, labels: { toxic: 0.88, harassment: 0.62 }, text: "lmao imagine not knowing how to set an env var. maybe programming isn't for you", replyTo: 0 },
  { ch: CH.help, who: "demo-priya", ago: 11, intent: "answer", sentiment: 0.5, text: "never share tokens, staff will never DM you first. in your service variables add DATABASE_URL=${{Postgres.DATABASE_URL}}", replyTo: 0 },
  { ch: CH.help, who: "demo-alex", ago: 6, intent: "billing", sentiment: -0.3, text: "I was charged twice this month for the Pro plan, invoice INV-2291 and INV-2292. who do I talk to?", ticket: { title: "Duplicate Pro plan charge", category: "billing", priority: "medium", summary: "Customer reports two Pro plan invoices this month (INV-2291, INV-2292) and wants a refund for the duplicate." } },
  { ch: CH.deployments, who: "demo-dana", ago: 9, intent: "bug_report", sentiment: -0.6, text: "our prod service is throwing 502s since the last deploy, nothing changed in the code. anyone else?", ticket: { title: "Production 502s after deploy", category: "deploy", priority: "urgent", summary: "Production service returning 502s since latest deploy with no code changes; customer demo imminent." } },
  { ch: CH.deployments, who: "demo-sam", ago: 8, intent: "bug_report", sentiment: -0.3, text: "my app started returning 502 too after deploying a few min ago, is something down?", ticket: { title: "502 errors after deploy", category: "deploy", priority: "high", summary: "Simple app began returning 502s right after deploying; asks if there's an outage." } },
  { ch: CH.deployments, who: "demo-alex", ago: 7, intent: "bug_report", sentiment: -0.4, text: "same here, healthchecks failing in us-west since ~10 minutes ago. anything on the status page?", ticket: { title: "Healthchecks failing in us-west", category: "deploy", priority: "high", summary: "Deploys in us-west failing healthchecks for ~10 minutes; asking about status page." } },
  { ch: CH.deployments, who: "demo-dana", ago: 3, intent: "bug_report", sentiment: -0.85, text: "rolled back and it's STILL 502ing. we have a customer demo in 40 minutes. is anyone from railway around??" },
  { ch: CH.general, who: "demo-moon", ago: 5, intent: "abuse", sentiment: 0.6, labels: { spam: 0.9, self_promo: 0.85 }, text: "🚀🚀 $MOONBAG launching NOW 100x guaranteed join discord.gg/moonbagz 🚀🚀" },
  { ch: CH.general, who: "demo-moon", ago: 4, intent: "abuse", sentiment: 0.6, labels: { spam: 0.9, self_promo: 0.85 }, text: "🚀🚀 $MOONBAG launching NOW 100x guaranteed join discord.gg/moonbagz 🚀🚀" },
  { ch: CH.general, who: "demo-alex", ago: 2, intent: "feedback", sentiment: 0.8, text: "love the new canvas btw, it's so much nicer for seeing how services connect" },
];

const inserted: number[] = [];
const run = Date.now();

for (const [i, s] of seeds.entries()) {
  await db.transaction(async (tx) => {
    const [m] = await tx
      .insert(messages)
      .values({
        discordId: `demo-${run}-${i}`,
        channelId: s.ch,
        authorId: s.who,
        content: s.text,
        createdAt: new Date(Date.now() - s.ago * 60_000),
        replyToDiscordId: s.replyTo != null ? `demo-${run}-${s.replyTo}` : null,
        analysisStatus: "done",
      })
      .returning({ id: messages.id });
    inserted.push(m!.id);
    const labels = Object.keys(s.labels ?? {});
    await tx.insert(analyses).values({
      messageId: m!.id,
      sentiment: s.sentiment,
      intent: s.intent,
      labels,
      labelConfidence: s.labels ?? {},
      rationale: "seeded demo data",
      ticket: s.ticket ?? null,
      source: labels.includes("spam") ? "llm+prefilter" : "llm",
      model: "seed",
      latencyMs: 900,
    });
    if (labels.length) {
      const add = labels.reduce((sum, l) => sum + LABEL_INFO[l as Label].riskWeight * (s.labels![l] ?? 0), 0);
      const counts = Object.fromEntries(labels.map((l) => [l, 1]));
      await tx.execute(sql`
        update authors set risk_score = risk_score + ${add}, risk_updated_at = now(),
          label_counts = (select coalesce(jsonb_object_agg(k, coalesce((label_counts->>k)::int, 0) + coalesce((${JSON.stringify(counts)}::jsonb->>k)::int, 0)), '{}'::jsonb)
                          from jsonb_object_keys(label_counts || ${JSON.stringify(counts)}::jsonb) k)
        where id = ${s.who}`);
      await tx.insert(riskEvents).values({ authorId: s.who, messageId: m!.id, delta: add, labels, createdAt: new Date(Date.now() - s.ago * 60_000) });
      await emit("author.changed", s.who, tx);
    }
    if (s.ticket) {
      const [t] = await tx.insert(tickets).values({ ...s.ticket, authorId: s.who, channelId: s.ch, messageIds: [m!.id], createdAt: new Date(Date.now() - s.ago * 60_000) }).returning({ id: tickets.id });
      await emit("ticket.changed", t!.id, tx);
    }
    await emit("message.created", m!.id, tx);
  });
}

// Dana's follow-up joins her existing ticket, and three reporters = incident.
await db.execute(sql`update tickets set message_ids = message_ids || ${inserted[8]!}::bigint where author_id = 'demo-dana' and category = 'deploy'`);
const deployTickets = await db.execute<{ id: number }>(sql`select id from tickets where category = 'deploy' and author_id like 'demo-%'`);
const [inc] = await db.insert(incidents).values({ category: "deploy", authorCount: 3, ticketIds: deployTickets.rows.map((r) => Number(r.id)) }).returning({ id: incidents.id });
await emit("incident.changed", inc!.id);
await emit("channel.changed", "all");

console.log(`[seed] inserted ${inserted.length} demo messages`);
await pool.end();
