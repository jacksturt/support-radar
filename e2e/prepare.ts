// Run by Playwright's API web server before the API starts, so the API never
// boots against a missing or unmigrated database.
import { E2E_DB_NAME } from "./constants.js";
import { prepare, reset } from "./db.js";

await prepare();
await reset();
console.log(`[e2e] ${E2E_DB_NAME} ready`);
