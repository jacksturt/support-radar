// Local Postgres for development without Docker: downloads a real Postgres
// binary (embedded-postgres) and runs it on port 5433 with data in ./.pgdata.
import { existsSync } from "node:fs";
import EmbeddedPostgres from "embedded-postgres";

const databaseDir = "./.pgdata";
const pg = new EmbeddedPostgres({
  databaseDir,
  user: "postgres",
  password: "postgres",
  port: 5433,
  persistent: true,
  // Without this, Windows initdb picks the system codepage and rejects emoji.
  initdbFlags: ["--encoding=UTF8", "--locale=C"],
});

if (!existsSync(databaseDir)) await pg.initialise();
await pg.start();
try {
  await pg.createDatabase("radar");
} catch {
  // already exists
}
console.log("[db] postgres://postgres:postgres@localhost:5433/radar (Ctrl+C to stop)");

const stop = async () => {
  await pg.stop();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
