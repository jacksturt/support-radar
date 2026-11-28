// Run by Playwright's API web server before the API starts, so the API never
// boots against a missing or unmigrated database.
import { prepare, reset } from "./db.js";

await prepare();
await reset();
console.log("[e2e] radar_e2e ready");
