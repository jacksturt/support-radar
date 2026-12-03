import { defineConfig, devices } from "@playwright/test";

// End-to-end tests for the dashboard: a real browser driving the real web app
// against the real API and a real Postgres (its own `radar_e2e` database).
// Discord and Claude are not involved. Tests write rows and outbox events
// straight to Postgres, which is exactly what the bot does, so the
// LISTEN -> SSE -> browser path is exercised for real. See TESTING.md.
//
// Prerequisite: `npm run db` (embedded Postgres on :5433) running.
// The API and web servers below start automatically on spare ports, so a
// running `npm run dev` doesn't interfere.
//
// Sharding: CI splits the suite across runners with `--shard=i/n`, each with
// its own Postgres. Locally, `npm run test:e2e:fast` runs shards side by side,
// and E2E_SHARD gives each its own ports, database and output folder (see
// e2e/constants.ts).
import { ADMIN_TOKEN, API_PORT, E2E_DB_NAME, LINEAR_WEBHOOK_SECRET, SESSION_SECRET, SHARD, WEB_PORT } from "./e2e/constants";

const suffix = SHARD ? `-${SHARD}` : "";

export default defineConfig({
  testDir: "./e2e",
  outputDir: `./e2e/.output${suffix}`,
  // Specs share one database and reset it, so run them one at a time.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 30_000,
  expect: { timeout: 8_000 },
  reporter: process.env.CI ? [["html", { open: "never" }], ["github"]] : "list",
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    // Use the locally installed Chrome; no browser download needed.
    channel: "chrome",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], channel: "chrome" }, testIgnore: /mobile\.spec/ },
    { name: "mobile", use: { ...devices["iPhone 13"], defaultBrowserType: "chromium", channel: "chrome" }, testMatch: /mobile\.spec/ },
  ],
  webServer: [
    {
      command: "npx tsx e2e/prepare.ts && npm run start -w @radar/api",
      url: `http://localhost:${API_PORT}/healthz`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        DATABASE_URL: `postgres://postgres:postgres@localhost:5433/${E2E_DB_NAME}`,
        PORT: String(API_PORT),
        ADMIN_TOKEN,
        // Sessions verify, but Discord sign-in itself stays off (no client id), so the token box is shown.
        SESSION_SECRET,
        DISCORD_CLIENT_ID: "",
        DISCORD_CLIENT_SECRET: "",
        CORS_ORIGINS: `http://localhost:${WEB_PORT}`,
        // Discord links (thread, message) are built from GUILD_ID. A fixed fake id,
        // so specs don't depend on whatever the local .env holds (CI has no .env).
        GUILD_ID: "100000000000000001",
        // Belt and braces: nothing in these tests should call Claude.
        DAILY_LLM_BUDGET_USD: "0",
        // Never create real Linear issues from tests; only the webhook side is exercised.
        LINEAR_API_KEY: "",
        LINEAR_TEAM_KEY: "",
        LINEAR_WEBHOOK_SECRET,
        // A small replay cap so the resync test needs hundreds of events, not thousands.
        // Must stay above REPLAY_OVERLAP (100) or every reconnect would resync.
        REPLAY_MAX: "300",
      },
    },
    {
      command: `npm run dev -w @radar/web -- --port ${WEB_PORT} --strictPort`,
      url: `http://localhost:${WEB_PORT}`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { VITE_API_URL: `http://localhost:${API_PORT}` },
    },
  ],
});
