// Waiting for migrations: only the api's pre-deploy runs `npm run migrate`, but
// Railway can start a new bot before that finishes. A bot on the new code and
// the old schema fails every insert and claim, so it would lose live messages.
// The bot waits here at boot instead, before it logs in to Discord or claims
// anything, and its boot backfill then catches up on what was said meanwhile.
// It only reads drizzle's bookkeeping table and never migrates itself, so it
// can't race the api's migrator. See /docs/operations#2-deploying.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { db } from "./db.js";

const journalPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../drizzle/meta/_journal.json");

/** The newest migration in the code: its tag and the `when` drizzle records as created_at once it has run. */
export function latestMigration(): { tag: string; when: number } {
  const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: { tag: string; when: number }[] };
  const last = journal.entries.at(-1);
  if (!last) throw new Error("drizzle journal has no migrations");
  return { tag: last.tag, when: last.when };
}

/** Whether the database has run every migration this code knows about. */
export async function migrationsApplied(): Promise<boolean> {
  const { when } = latestMigration();
  try {
    const result = await db.execute<{ at: string | null }>(sql`select max(created_at)::text as at from drizzle.__drizzle_migrations`);
    return Number(result.rows[0]?.at ?? 0) >= when;
  } catch {
    // No bookkeeping table yet: nothing has been migrated.
    return false;
  }
}

/**
 * Resolve once the database schema matches this code's migrations, polling
 * every `intervalMs`. After `timeoutMs` it throws, so the process exits and
 * the platform's restart policy makes the failure visible instead of a bot
 * that silently waits forever.
 */
export async function waitForMigrations({ label, timeoutMs = 10 * 60_000, intervalMs = 5_000 }: { label: string; timeoutMs?: number; intervalMs?: number }): Promise<void> {
  const { tag } = latestMigration();
  const deadline = Date.now() + timeoutMs;
  let logged = false;
  while (!(await migrationsApplied())) {
    if (Date.now() > deadline) throw new Error(`[${label}] database still lacks migration ${tag} after ${Math.round(timeoutMs / 60_000)} min; is the api's pre-deploy migration failing?`);
    if (!logged) console.log(`[${label}] waiting for migration ${tag} (the api's pre-deploy runs it)`);
    logged = true;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  if (logged) console.log(`[${label}] migration ${tag} is in, starting`);
}
