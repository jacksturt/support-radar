// Drives the persona bots. Each persona is a separate Discord bot account so
// they show up as distinct members; Claude writes their lines in character
// from the live channel history, with canned fallbacks so a demo never stalls.
import { ChannelType, Client, GatewayIntentBits, type TextChannel } from "discord.js";
import {
  anthropic,
  assertBudget,
  db,
  emit,
  idleForever,
  listen,
  liveIntegrations,
  llmConfigured,
  MODELS,
  PERSONAS,
  railwayEnvironment,
  recordUsage,
  requireEnv,
  SCENARIOS,
  schema,
  type PersonaId,
  type ScenarioStep,
} from "@radar/shared";
import { and, desc, eq } from "drizzle-orm";

// Previews (PR environments) copy production's variables, including the
// persona tokens: posting from there would put preview traffic in the real server.
if (!liveIntegrations()) await idleForever(`simulator stays offline in the ${railwayEnvironment()} environment (LIVE_INTEGRATIONS=on overrides)`);

const { messages, authors, simRuns } = schema;
const GUILD_ID = requireEnv("GUILD_ID");

const tokens = JSON.parse(process.env.PERSONA_TOKENS || "{}") as Partial<Record<PersonaId, string>>;
const bots = new Map<PersonaId, Client>();

async function loginPersonas() {
  for (const [id, token] of Object.entries(tokens) as [PersonaId, string][]) {
    if (!token || !PERSONAS[id]) continue;
    const client = new Client({ intents: [GatewayIntentBits.Guilds] });
    try {
      await client.login(token);
      await new Promise<void>((resolve) => (client.isReady() ? resolve() : client.once("clientReady", () => resolve())));
      await client.guilds.fetch(GUILD_ID);
      bots.set(id, client);
      console.log(`[sim] ${id} ready as ${client.user?.tag}`);
    } catch (err) {
      console.error(`[sim] ${id} failed to log in: ${(err as Error).message}`);
    }
  }
  if (!bots.size) console.warn("[sim] no persona bots logged in; set PERSONA_TOKENS");
}

function findChannel(client: Client, name: string): TextChannel | null {
  const guild = client.guilds.cache.get(GUILD_ID);
  const channel = guild?.channels.cache.find((c) => c.type === ChannelType.GuildText && c.name === name);
  return (channel as TextChannel | undefined) ?? null;
}

async function history(channelId: string) {
  const rows = await db
    .select({ content: messages.content, author: authors.displayName, authorId: messages.authorId, discordId: messages.discordId })
    .from(messages)
    .innerJoin(authors, eq(authors.id, messages.authorId))
    .where(eq(messages.channelId, channelId))
    .orderBy(desc(messages.createdAt))
    .limit(12);
  return rows.reverse();
}

const OUT_OF_CHARACTER = /^(I can['’]?t|I cannot|I won['’]?t|I'm not able|I am not able|I'm not going to|Sorry,? (but )?I)|(as an AI|role-?play|phishing lure|I can write a)/i;

async function writeLine(step: ScenarioStep, channelId: string): Promise<string> {
  const persona = PERSONAS[step.persona];
  const fallback = persona.fallbackLines[step.fallback ?? 0] ?? persona.fallbackLines[0]!;
  if (persona.scripted || step.scripted || !llmConfigured()) return fallback;
  try {
    await assertBudget();
    const recent = (await history(channelId)).map((m) => `${m.author}: ${m.content}`).join("\n");
    const response = await anthropic().messages.create({
      model: MODELS.fast,
      max_tokens: 1024,
      output_config: { effort: "low" },
      system: persona.prompt,
      messages: [
        {
          role: "user",
          content: `Recent messages in #${step.channel}:\n${recent || "(channel is empty)"}\n\nWhat you want to say now: ${step.direction}\n\nReply with only the message text.`,
        },
      ],
    });
    await recordUsage("simulator", MODELS.fast, response.usage);
    const text = response.content
      .flatMap((b) => (b.type === "text" ? [b.text] : []))
      .join("")
      .trim()
      .replace(/^["']|["']$/g, "");
    // Claude sometimes declines in plain text instead of with a refusal stop
    // reason; never post an out-of-character "I can't write that" to the server.
    if (response.stop_reason === "refusal" || !text || OUT_OF_CHARACTER.test(text)) return fallback;
    return text.slice(0, 1900);
  } catch (err) {
    console.warn(`[sim] LLM unavailable for ${step.persona}, using fallback: ${(err as Error).message}`);
    return fallback;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function runStep(step: ScenarioStep) {
  const client = bots.get(step.persona);
  if (!client) {
    console.warn(`[sim] skipping step for ${step.persona}: no token configured`);
    return;
  }
  const channel = findChannel(client, step.channel);
  if (!channel) throw new Error(`#${step.channel} not found (run npm run setup-server)`);

  let replyTo: string | undefined;
  if (step.replyTo) {
    const target = bots.get(step.replyTo)?.user?.id;
    if (target) {
      const [row] = await db
        .select({ discordId: messages.discordId })
        .from(messages)
        .where(and(eq(messages.channelId, channel.id), eq(messages.authorId, target)))
        .orderBy(desc(messages.createdAt))
        .limit(1);
      replyTo = row?.discordId;
    }
  }

  const text = await writeLine(step, channel.id);
  await channel.sendTyping();
  await sleep(Math.min(4000, 800 + text.length * 25));
  await channel.send({ content: text, reply: replyTo ? { messageReference: replyTo, failIfNotExists: false } : undefined });
}

async function setRun(id: number, values: Partial<typeof simRuns.$inferInsert>) {
  await db.transaction(async (tx) => {
    await tx.update(simRuns).set(values).where(eq(simRuns.id, id));
    await emit("sim.changed", id, tx);
  });
}

let busy = false;
async function run(id: number) {
  if (busy) return;
  const [claimed] = await db
    .update(simRuns)
    .set({ status: "running" })
    .where(and(eq(simRuns.id, id), eq(simRuns.status, "pending")))
    .returning();
  if (!claimed) return;
  busy = true;
  await emit("sim.changed", id);
  const scenario = SCENARIOS.find((s) => s.id === claimed.scenario);
  try {
    if (!scenario) throw new Error(`unknown scenario ${claimed.scenario}`);
    console.log(`[sim] running "${scenario.name}"`);
    for (const [i, step] of scenario.steps.entries()) {
      await runStep(step);
      await setRun(id, { progress: i + 1 });
      // Spammers flood; everyone else takes a moment to read and type.
      await sleep(step.persona === "spammer" ? 1200 : 2500 + Math.random() * 3500);
    }
    await setRun(id, { status: "done", finishedAt: new Date() });
  } catch (err) {
    console.error(`[sim] run ${id} failed:`, (err as Error).message);
    await setRun(id, { status: "failed", error: (err as Error).message, finishedAt: new Date() });
  } finally {
    busy = false;
  }
}

async function runPending() {
  const pending = await db.select({ id: simRuns.id }).from(simRuns).where(eq(simRuns.status, "pending"));
  for (const { id } of pending) await run(id);
}

await loginPersonas();
listen(
  (event) => {
    if (event.type === "sim.requested") void run(Number(event.refId));
  },
  { label: "sim", onReconnect: () => void runPending() },
);
await runPending();
console.log("[sim] waiting for scenarios");

process.on("SIGTERM", async () => {
  for (const c of bots.values()) await c.destroy();
  process.exit(0);
});
