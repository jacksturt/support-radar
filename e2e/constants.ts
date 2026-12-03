export const ADMIN_TOKEN = "e2e-admin-token";
/** Signs Discord sign-in sessions in the e2e API; tests mint sessions with the same secret (Discord itself is never called). */
export const SESSION_SECRET = "e2e-session-secret";
/** The e2e API verifies Linear webhooks with this secret; issue creation itself is disabled (no API key). */
export const LINEAR_WEBHOOK_SECRET = "e2e-linear-webhook-secret";

/**
 * Which local shard this run is (`E2E_SHARD`, set by `npm run test:e2e:fast`).
 * Each shard gets its own ports and database so shards can run side by side on
 * one machine: shard 0 (the default, and CI) uses 8788 / 5174 / radar_e2e,
 * shard N adds N*10 to the ports and uses radar_e2e_N. Playwright passes the
 * variable on to its web servers and test workers, so every process agrees.
 */
export const SHARD = Number(process.env.E2E_SHARD || 0);
export const API_PORT = 8788 + SHARD * 10;
export const WEB_PORT = 5174 + SHARD * 10;
export const E2E_DB_NAME = SHARD ? `radar_e2e_${SHARD}` : "radar_e2e";
export const API_URL = `http://localhost:${API_PORT}`;
export const WEB_URL = `http://localhost:${WEB_PORT}`;
