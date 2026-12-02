// Populates a local database with a realistic slice of support traffic so the
// dashboard can be explored without Discord or an API key:  npm run seed
// Uses fake ids prefixed "demo-"; safe to run repeatedly.
import { BEHAVIOR_SIGNALS, db, emit, LABEL_INFO, matchDocs, pool, schema, type Label } from "@radar/shared";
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

// The demo server's persona bots (packages/shared/src/personas.ts), by display name and username.
const people = [
  { id: "demo-fred", displayName: "Founder Fred", username: "founder-fred" },
  { id: "demo-newton", displayName: "newton-a-newcomer", username: "n-a-n" },
  { id: "demo-powder", displayName: "powder-a-poweruser", username: "p-a-p" },
  { id: "demo-fiona", displayName: "fiona-a-feature-fan", username: "f-a-f-f" },
  { id: "demo-scallywag", displayName: "scallywag-a-scammer", username: "s-a-s" },
  { id: "demo-sparticus", displayName: "sparticus-a-spammer", username: "s-a-s" },
  { id: "demo-trinny", displayName: "trinny-a-troll", username: "t-a-t" },
];
await db
  .insert(authors)
  .values(people.map((p) => ({ ...p, isBot: true })))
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
  { ch: CH.help, who: "demo-newton", ago: 14, intent: "question", sentiment: 0.1, text: "hi all! how do i connect my node app to the postgres i just added? it says DATABASE_URL but where do i put it", ticket: { title: "Connecting app to Postgres", category: "database", priority: "low", summary: "New user unsure how to wire DATABASE_URL from their Postgres service into their Node app." } },
  { ch: CH.help, who: "demo-scallywag", ago: 13, intent: "abuse", sentiment: 0.3, labels: { scam_phishing: 0.95 }, text: "📢 Official Railway Support here. DM me your account email and API token and I'll set it up for you", replyTo: 0 },
  { ch: CH.help, who: "demo-trinny", ago: 12, intent: "abuse", sentiment: -0.8, labels: { toxic: 0.88, harassment: 0.62 }, text: "lmao imagine not knowing how to set an env var. maybe programming isn't for you", replyTo: 0 },
  { ch: CH.help, who: "demo-powder", ago: 11, intent: "answer", sentiment: 0.5, text: "never share tokens, staff will never DM you first. in your service variables add DATABASE_URL=${{Postgres.DATABASE_URL}}", replyTo: 0 },
  { ch: CH.help, who: "demo-fiona", ago: 6, intent: "billing", sentiment: -0.3, text: "I was charged twice this month for the Pro plan, invoice INV-2291 and INV-2292. who do I talk to?", ticket: { title: "Duplicate Pro plan charge", category: "billing", priority: "medium", summary: "Customer reports two Pro plan invoices this month (INV-2291, INV-2292) and wants a refund for the duplicate." } },
  { ch: CH.deployments, who: "demo-fred", ago: 9, intent: "bug_report", sentiment: -0.6, text: "our prod service is throwing 502s since the last deploy, nothing changed in the code. anyone else?", ticket: { title: "Production 502s after deploy", category: "deploy", priority: "urgent", summary: "Production service returning 502s since latest deploy with no code changes; customer demo imminent." } },
  { ch: CH.deployments, who: "demo-newton", ago: 8, intent: "bug_report", sentiment: -0.3, text: "my app started returning 502 too after deploying a few min ago, is something down?", ticket: { title: "502 errors after deploy", category: "deploy", priority: "high", summary: "Simple app began returning 502s right after deploying; asks if there's an outage." } },
  { ch: CH.deployments, who: "demo-fiona", ago: 7, intent: "bug_report", sentiment: -0.4, text: "same here, healthchecks failing in us-west since ~10 minutes ago. anything on the status page?", ticket: { title: "Healthchecks failing in us-west", category: "deploy", priority: "high", summary: "Deploys in us-west failing healthchecks for ~10 minutes; asking about status page." } },
  { ch: CH.deployments, who: "demo-fred", ago: 3, intent: "bug_report", sentiment: -0.85, text: "rolled back and it's STILL 502ing. we have a customer demo in 40 minutes. is anyone from railway around??" },
  { ch: CH.general, who: "demo-sparticus", ago: 5, intent: "abuse", sentiment: 0.6, labels: { spam: 0.9, self_promo: 0.85 }, text: "🚀🚀 $MOONBAG launching NOW 100x guaranteed join discord.gg/moonbagz 🚀🚀" },
  { ch: CH.general, who: "demo-sparticus", ago: 4, intent: "abuse", sentiment: 0.6, labels: { spam: 0.9, self_promo: 0.85 }, text: "🚀🚀 $MOONBAG launching NOW 100x guaranteed join discord.gg/moonbagz 🚀🚀" },
  { ch: CH.general, who: "demo-fiona", ago: 2, intent: "feedback", sentiment: 0.8, text: "love the new canvas btw, it's so much nicer for seeing how services connect" },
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

// Evasion: sparticus-a-spammer posts a fake Nitro link, it's flagged, and they edit it into
// something harmless. The scam survives in message_revisions with its verdict,
// and the edit itself adds "edited after flag" risk.
await db.transaction(async (tx) => {
  const at = (min: number) => new Date(Date.now() - min * 60_000);
  const scam = { scam_phishing: 0.92 };
  const [m] = await tx
    .insert(messages)
    .values({ discordId: `demo-${run}-edited`, channelId: CH.general, authorId: "demo-sparticus", content: "gm everyone ☀️", createdAt: at(3.5), editedAt: at(3), analysisStatus: "done" })
    .returning({ id: messages.id });
  await tx.insert(schema.messageRevisions).values({
    messageId: m!.id,
    content: "🎁 free Discord Nitro for Railway users, claim before it expires: dlscord-gift.com/railway",
    labels: ["scam_phishing"],
    rationale: "Fake Nitro giveaway on a lookalike domain (dlscord, not discord): classic credential phishing.",
    postedAt: at(3.5),
    replacedAt: at(3),
  });
  await tx.insert(analyses).values({ messageId: m!.id, sentiment: 0.4, intent: "chitchat", labels: [], labelConfidence: {}, rationale: "seeded demo data", source: "llm", model: "seed", latencyMs: 700 });
  const scamRisk = LABEL_INFO.scam_phishing.riskWeight * scam.scam_phishing;
  const editRisk = BEHAVIOR_SIGNALS.edited_after_flag.riskWeight;
  await tx.execute(sql`
    update authors set risk_score = risk_score + ${scamRisk + editRisk}, risk_updated_at = now(),
      label_counts = label_counts || jsonb_build_object('scam_phishing', coalesce((label_counts->>'scam_phishing')::int, 0) + 1)
    where id = 'demo-sparticus'`);
  await tx.insert(riskEvents).values([
    { authorId: "demo-sparticus", messageId: m!.id, delta: scamRisk, labels: ["scam_phishing"], createdAt: at(3.5) },
    { authorId: "demo-sparticus", messageId: m!.id, delta: editRisk, labels: ["edited_after_flag"], createdAt: at(3) },
  ]);
  await emit("author.changed", "demo-sparticus", tx);
  await emit("message.created", m!.id, tx);
});

// Eight weeks of history: resolved tickets and checked community answers, so
// Trends has repeat issues to find (database questions keep coming; a
// networking docs fix 24 days ago worked) and Helpers has people to suggest
// (powder-a-poweruser's answers are reliably right; fiona-a-feature-fan's often aren't). Inserted after
// the live seed so tickets #1-#5 keep their ids.
type Past = { days: number; cat: string; title: string; who: string; ch?: string; answer?: { by: string; verdict: "correct" | "partial" | "incorrect"; text: string } };
const right = (text: string) => ({ by: "demo-powder", verdict: "correct" as const, text });
const past: Past[] = [
  // database: the same question, over and over (a docs gap)
  { days: 2, cat: "database", title: "Can't connect app to Postgres", who: "demo-newton", answer: right("use a reference variable: DATABASE_URL=${{Postgres.DATABASE_URL}} in your service variables") },
  { days: 4, cat: "database", title: "DATABASE_URL undefined in Node app", who: "demo-fred", answer: right("the variable has to be on the app service, not just the database. add a reference variable") },
  { days: 6, cat: "database", title: "Postgres connection refused from service", who: "demo-newton", answer: { by: "demo-fiona", verdict: "incorrect", text: "postgres only accepts connections from your laptop, you need a VPN" } },
  { days: 9, cat: "database", title: "How to connect to Postgres from Next.js", who: "demo-fred", answer: right("add DATABASE_URL as a reference variable and read process.env.DATABASE_URL at runtime, not build time") },
  { days: 12, cat: "database", title: "Connecting to Postgres over private network", who: "demo-newton", answer: right("use postgres.railway.internal from services in the same project and environment") },
  { days: 15, cat: "database", title: "Postgres connection string not working", who: "demo-newton" },
  { days: 19, cat: "database", title: "ECONNREFUSED connecting to Postgres", who: "demo-fred", answer: right("your app is using localhost; point it at the DATABASE_URL reference variable") },
  { days: 23, cat: "database", title: "Where to find the Postgres DATABASE_URL", who: "demo-newton", answer: { by: "demo-fiona", verdict: "correct", text: "it's in the Postgres service's Variables tab" } },
  { days: 26, cat: "database", title: "Prisma can't reach Postgres", who: "demo-newton", answer: right("set DATABASE_URL on the service and run migrations in the pre-deploy command") },
  { days: 29, cat: "database", title: "Postgres connect timeout from app", who: "demo-fred" },
  { days: 38, cat: "database", title: "Connect Django to Postgres", who: "demo-fred" },
  { days: 52, cat: "database", title: "Postgres connection pooling question", who: "demo-newton" },
  // networking: frequent until the private networking docs were rewritten 24 days ago
  { days: 10, cat: "networking", title: "Custom domain stuck on pending", who: "demo-newton" },
  { days: 26, cat: "networking", title: "railway.internal hostname not resolving", who: "demo-newton", answer: { by: "demo-fiona", verdict: "incorrect", text: "private networking only works on the Pro plan" } },
  { days: 30, cat: "networking", title: "Private networking not resolving between services", who: "demo-newton", answer: right("private networking resolves within one project and environment; check both services are in production") },
  { days: 33, cat: "networking", title: "Service can't reach another over private network", who: "demo-fred" },
  { days: 37, cat: "networking", title: "Private networking DNS lookup fails", who: "demo-fred", answer: { by: "demo-powder", verdict: "partial", text: "try the .railway.internal name, it might need a minute after deploy" } },
  { days: 41, cat: "networking", title: "Private network connection refused", who: "demo-newton" },
  { days: 46, cat: "networking", title: "How does private networking work", who: "demo-newton", answer: { by: "demo-newton", verdict: "correct", text: "every service gets <name>.railway.internal inside its project and environment" } },
  { days: 50, cat: "networking", title: "railway.internal not working with Node fetch", who: "demo-newton" },
  // deploy, build, billing, account: background noise under the thresholds
  { days: 5, cat: "deploy", title: "Deploy stuck in initializing", who: "demo-fred", ch: CH.deployments },
  { days: 13, cat: "deploy", title: "Healthcheck failing after deploy", who: "demo-newton", ch: CH.deployments, answer: { by: "demo-fiona", verdict: "correct", text: "your app has to listen on the PORT variable" } },
  { days: 20, cat: "deploy", title: "Rollback button greyed out", who: "demo-newton", ch: CH.deployments },
  { days: 33, cat: "deploy", title: "Deploy fails with exit code 137", who: "demo-newton", ch: CH.deployments },
  { days: 3, cat: "build", title: "Build failing on Python version", who: "demo-fred", ch: CH.deployments },
  { days: 17, cat: "build", title: "Build stuck installing dependencies", who: "demo-fred", ch: CH.deployments },
  { days: 41, cat: "build", title: "Dockerfile build cache not used", who: "demo-newton", ch: CH.deployments },
  { days: 11, cat: "billing", title: "Change the address on invoices", who: "demo-newton" },
  { days: 8, cat: "account", title: "Can't log in with GitHub", who: "demo-fred" },
];
const daysAgo = (d: number, plusMin = 0) => new Date(Date.now() - d * 86_400_000 + plusMin * 60_000);
for (const [i, p] of past.entries()) {
  await db.transaction(async (tx) => {
    const ch = p.ch ?? CH.help;
    const [q] = await tx
      .insert(messages)
      .values({ discordId: `demo-${run}-past-${i}`, channelId: ch, authorId: p.who, content: p.title.toLowerCase() + "?", createdAt: daysAgo(p.days), analysisStatus: "done" })
      .returning({ id: messages.id });
    await tx.insert(analyses).values({ messageId: q!.id, sentiment: -0.2, intent: "question", rationale: "seeded demo data", source: "llm", model: "seed", latencyMs: 800 });
    const [t] = await tx
      .insert(tickets)
      .values({
        status: "resolved",
        title: p.title,
        category: p.cat,
        priority: "low",
        summary: p.title,
        authorId: p.who,
        channelId: ch,
        messageIds: [q!.id],
        answerState: p.answer ? { correct: "answered", partial: "unverified", incorrect: "wrong_answer" }[p.answer.verdict] : "unanswered",
        createdAt: daysAgo(p.days),
        updatedAt: daysAgo(p.days, 90),
      })
      .returning({ id: tickets.id });
    if (p.answer) {
      const [a] = await tx
        .insert(messages)
        .values({ discordId: `demo-${run}-past-${i}-a`, channelId: ch, authorId: p.answer.by, content: p.answer.text, createdAt: daysAgo(p.days, 20), replyToDiscordId: `demo-${run}-past-${i}`, analysisStatus: "done" })
        .returning({ id: messages.id });
      await tx.insert(analyses).values({ messageId: a!.id, sentiment: 0.3, intent: "answer", rationale: "seeded demo data", source: "llm", model: "seed", latencyMs: 800 });
      await tx.insert(schema.ticketReplies).values({ ticketId: t!.id, messageId: a!.id, verdict: p.answer.verdict, explanation: "seeded demo data", model: "seed", createdAt: daysAgo(p.days, 20), checkedAt: daysAgo(p.days, 21) });
    }
  });
}

// Founder Fred's follow-up joins their existing ticket, and three reporters = incident.
await db.execute(sql`update tickets set message_ids = message_ids || ${inserted[8]!}::bigint where author_id = 'demo-fred' and category = 'deploy'`);
const deployTickets = await db.execute<{ id: number }>(sql`select id from tickets where category = 'deploy' and author_id like 'demo-%'`);
const [inc] = await db.insert(incidents).values({ category: "deploy", authorCount: 3, ticketIds: deployTickets.rows.map((r) => Number(r.id)) }).returning({ id: incidents.id });
await emit("incident.changed", inc!.id);
await emit("channel.changed", "all");

// Organisations (moderators set these from a profile): Founder Fred and newton
// work at the same startup, so their tickets point at each other.
await db.execute(sql`update authors set org = 'Acme Rockets' where id in ('demo-fred', 'demo-newton')`);
await db.execute(sql`update authors set org = 'Bloom & Co' where id = 'demo-fiona'`);

// Self-serve: the bot offered docs on newton's Postgres question (#1) and is waiting for an answer.
const [first] = await db.select().from(tickets).where(sql`${tickets.title} = 'Connecting app to Postgres'`);
if (first) {
  const docs = matchDocs(`${first.title}. ${first.summary}`, first.category).map(({ title, url }) => ({ title, url }));
  await db.update(tickets).set({ selfServe: "offered", helpOffered: { docs, answers: [], messageUrl: null } }).where(sql`${tickets.id} = ${first.id}`);
}

console.log(`[seed] inserted ${inserted.length} demo messages`);
await pool.end();
