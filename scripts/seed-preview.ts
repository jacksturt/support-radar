// Runs before each API deploy (after migrations). In a preview environment
// (a PR environment or any non-production one) with an empty database, it
// loads the demo data so the preview dashboard has something to show: the bot
// is offline there (liveIntegrations), so nothing else would fill it.
// Production and local runs do nothing.
import { db, pool, railwayEnvironment, schema } from "@radar/shared";

const env = railwayEnvironment();
if (env === null || env === "production") {
  console.log(`[seed-preview] skipped (${env ?? "not on Railway"})`);
} else {
  const [any] = await db.select({ id: schema.tickets.id }).from(schema.tickets).limit(1);
  if (any) console.log(`[seed-preview] ${env}: database already has data, leaving it`);
  else {
    console.log(`[seed-preview] ${env}: empty database, loading demo data`);
    await import("./seed-demo.js");
  }
}
await pool.end().catch(() => {});
