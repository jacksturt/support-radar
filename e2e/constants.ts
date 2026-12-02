export const ADMIN_TOKEN = "e2e-admin-token";
/** Signs Discord sign-in sessions in the e2e API; tests mint sessions with the same secret (Discord itself is never called). */
export const SESSION_SECRET = "e2e-session-secret";
export const API_URL = "http://localhost:8788";
/** The e2e API verifies Linear webhooks with this secret; issue creation itself is disabled (no API key). */
export const LINEAR_WEBHOOK_SECRET = "e2e-linear-webhook-secret";
