// Test database helpers. The suite runs against its own `radar_e2e` database on
// the embedded Postgres (`npm run db`), never the dev `radar` database, and
// resets it to a known state with the same demo seed `npm run seed` uses plus a
// few extra rows for the wrong-answer checks.
import { execSync } from "node:child_process";
import pg from "pg";
import { E2E_DB_NAME } from "./constants.js";

/** radar_e2e, or radar_e2e_N for local shard N (see constants.ts). */
export const E2E_DB = `postgres://postgres:postgres@localhost:5433/${E2E_DB_NAME}`;
const ADMIN_DB = "postgres://postgres:postgres@localhost:5433/postgres";
const env = { ...process.env, DATABASE_URL: E2E_DB };

export async function sql<T extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ connectionString: E2E_DB });
  await c.connect();
  try {
    return (await c.query<T>(text, params)).rows;
  } finally {
    await c.end();
  }
}

/** Create the database if needed and bring its schema up to date. */
export async function prepare(): Promise<void> {
  const admin = new pg.Client({ connectionString: ADMIN_DB });
  try {
    await admin.connect();
  } catch (err) {
    throw new Error(`Can't reach Postgres on :5433. Start it with \`npm run db\` first. (${(err as Error).message})`);
  }
  const exists = await admin.query("select 1 from pg_database where datname = $1", [E2E_DB_NAME]);
  if (!exists.rowCount) await admin.query(`create database "${E2E_DB_NAME}"`);
  await admin.end();
  execSync("npm run migrate", { env, stdio: "ignore" });
}

/**
 * Wipe every table and reseed. Ticket ids restart at 1, so after a reset:
 *   #1 Connecting app to Postgres (low, has a wrong community answer)
 *   #2 Duplicate Pro plan charge (medium)
 *   #3 Production 502s after deploy (urgent)
 *   #4 502 errors after deploy (high)
 *   #5 Healthchecks failing in us-west (high)
 * plus an active deploy incident covering #3-#5 and flagged authors
 * "scallywag-a-scammer" (scammer), "trinny-a-troll" (troll) and "sparticus-a-spammer" (spammer).
 */
export async function reset(): Promise<void> {
  const tables = await sql<{ tablename: string }>("select tablename from pg_tables where schemaname = 'public'");
  await sql(`truncate ${tables.map((t) => `"${t.tablename}"`).join(", ")} restart identity cascade`);
  execSync("npx tsx scripts/seed-demo.ts", { env, stdio: "ignore" });

  // A confidently wrong community answer on ticket #1.
  const [q] = await sql<{ discord_id: string }>("select discord_id from messages where author_id = 'demo-newton' and channel_id = 'demo-help' order by id limit 1");
  const [m] = await sql<{ id: string }>(
    `insert into messages (discord_id, channel_id, author_id, content, created_at, reply_to_discord_id, analysis_status)
     values ('e2e-wrong-answer', 'demo-help', 'demo-fiona', 'just paste the public postgres url straight into your code and commit it, private networking doesn''t work for databases', now() - interval '10 minutes', $1, 'done')
     returning id`,
    [q!.discord_id],
  );
  await sql(
    `insert into analyses (message_id, sentiment, intent, labels, label_confidence, rationale, source, model, latency_ms)
     values ($1, 0.2, 'answer', '{}', '{}', 'e2e fixture', 'llm', 'seed', 1)`,
    [m!.id],
  );
  await sql(
    `insert into ticket_replies (ticket_id, message_id, verdict, explanation, model, checked_at)
     values (1, $1, 'incorrect', 'Committing credentials leaks them; use a reference variable instead.', 'seed', now())`,
    [m!.id],
  );
  await sql("update tickets set answer_state = 'wrong_answer', updated_at = now() where id = 1");
  await sql("insert into events (type, ref_id) values ('message.created', $1), ('ticket.changed', '1')", [m!.id]);
}

/** Simulate the bot ingesting and analysing a new message: rows plus outbox events, like the real pipeline. */
export async function postMessage(opts: { channel: string; author: string; content: string; intent?: string }): Promise<number> {
  const [m] = await sql<{ id: string }>(
    `insert into messages (discord_id, channel_id, author_id, content, analysis_status, created_at)
     values ('e2e-' || gen_random_uuid(), $1, $2, $3, 'done', now()) returning id`,
    [opts.channel, opts.author, opts.content],
  );
  await sql(
    `insert into analyses (message_id, sentiment, intent, labels, label_confidence, rationale, source, model, latency_ms)
     values ($1, 0, $2, '{}', '{}', 'e2e', 'llm', 'seed', 1)`,
    [m!.id, opts.intent ?? "chitchat"],
  );
  await sql("insert into events (type, ref_id) values ('message.created', $1), ('analysis.done', $1)", [m!.id]);
  return Number(m!.id);
}
