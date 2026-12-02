// Railway infrastructure for Sturt's Station. Preview with `railway config plan`,
// apply with `railway config apply`.
//
// Secrets (tokens, API keys, GUILD_ID) are set directly in Railway and kept
// with preserve(), so they never live in git. Generated *.up.railway.app
// domains can't be declared here; they were created once with
// `railway domain --service <name> --port 8080`.
import { defineRailway, github, postgres, preserve, project, service } from "railway/iac";

const REPO = "jacksturt/support-radar";
// checkSuites = Railway's "Wait for CI": a push to main deploys only after the
// commit's GitHub checks (.github/workflows/ci.yml: typecheck + e2e) pass, and
// is skipped if they fail. See docs/operations.md#ci.
const source = () => github(REPO, { branch: "main", checkSuites: true });

/** Rebuild a service only when its own code, the shared package or the lockfile changes. */
const watch = (...paths: string[]) => [...paths, "packages/shared/**", "package.json", "package-lock.json"];

export default defineRailway(() => {
  const db = postgres("Postgres");

  const api = service("api", {
    source: source(),
    build: { builder: "RAILPACK", watchPatterns: watch("apps/api/**") },
    deploy: {
      startCommand: "npm run start -w @radar/api",
      // Migrations gate the deploy: if they fail, the old version keeps serving.
      // In a PR environment (empty database) the demo data is loaded next; a no-op in production.
      preDeployCommand: ["npm run migrate && npm run seed:preview"],
      healthcheckPath: "/healthz",
      healthcheckTimeout: 60,
      restartPolicyType: "ON_FAILURE",
      restartPolicyMaxRetries: 10,
    },
    env: {
      PORT: "8080",
      DATABASE_URL: db.env.DATABASE_URL,
      ANTHROPIC_API_KEY: preserve(),
      // Break-glass and scripts; moderators normally use Sign in with Discord (apps/api/src/auth.ts).
      ADMIN_TOKEN: preserve(),
      // Sign in with Discord: the bot's application (OAuth2 page) and the key that signs sessions.
      DISCORD_CLIENT_ID: preserve(),
      DISCORD_CLIENT_SECRET: preserve(),
      SESSION_SECRET: preserve(),
      // The OAuth callback, registered as a redirect in the Discord developer portal.
      PUBLIC_API_URL: "https://${{api.RAILWAY_PUBLIC_DOMAIN}}",
      DAILY_LLM_BUDGET_USD: "1.00",
      CORS_ORIGINS: "https://${{web.RAILWAY_PUBLIC_DOMAIN}}",
      // Linear sync (apps/api/src/linear.ts) and Discord links in issue bodies.
      GUILD_ID: preserve(),
      LINEAR_API_KEY: preserve(),
      LINEAR_TEAM_KEY: preserve(),
      LINEAR_WEBHOOK_SECRET: preserve(),
      // Connect Linear (apps/api/src/linear-auth.ts): the OAuth application that links a moderator's Linear account.
      LINEAR_CLIENT_ID: preserve(),
      LINEAR_CLIENT_SECRET: preserve(),
    },
  });

  // Exactly one replica: Discord allows one gateway session per bot token.
  // In PR environments the bot idles instead of logging in (liveIntegrations in
  // packages/shared/src/env.ts), since they copy production's DISCORD_TOKEN.
  const bot = service("bot", {
    source: source(),
    build: { builder: "RAILPACK", watchPatterns: watch("apps/bot/**") },
    deploy: {
      startCommand: "npm run start -w @radar/bot",
      numReplicas: 1,
      // Bounded: an unbounded restart loop burns Discord session starts (the bot also retries logins in-process).
      restartPolicyType: "ON_FAILURE",
      restartPolicyMaxRetries: 10,
    },
    env: {
      DATABASE_URL: db.env.DATABASE_URL,
      DISCORD_TOKEN: preserve(),
      GUILD_ID: preserve(),
      ANTHROPIC_API_KEY: preserve(),
      DAILY_LLM_BUDGET_USD: "1.00",
    },
  });

  const simulator = service("simulator", {
    source: source(),
    build: { builder: "RAILPACK", watchPatterns: watch("apps/simulator/**") },
    deploy: {
      startCommand: "npm run start -w @radar/simulator",
      numReplicas: 1,
      // Bounded: an unbounded restart loop burns Discord session starts (the bot also retries logins in-process).
      restartPolicyType: "ON_FAILURE",
      restartPolicyMaxRetries: 10,
    },
    env: {
      DATABASE_URL: db.env.DATABASE_URL,
      GUILD_ID: preserve(),
      PERSONA_TOKENS: preserve(),
      ANTHROPIC_API_KEY: preserve(),
      DAILY_LLM_BUDGET_USD: "1.00",
    },
  });

  const web = service("web", {
    source: source(),
    build: {
      builder: "RAILPACK",
      buildCommand: "npm run build -w @radar/web",
      // The in-app docs resolve code references across the whole repo at build
      // time, so any code change rebuilds web (static and cheap) to keep line numbers exact.
      watchPatterns: ["apps/**", "packages/**", "e2e/**", ".railway/**", ".github/**", "playwright.config.ts", "package-lock.json"],
    },
    deploy: {
      startCommand: "npm run start -w @radar/web",
      healthcheckPath: "/",
      restartPolicyType: "ON_FAILURE",
    },
    env: {
      PORT: "8080",
      // Vite inlines this at build time.
      VITE_API_URL: "https://${{api.RAILWAY_PUBLIC_DOMAIN}}",
      // Dev tools (the /dev/checklist QA page) in this build. It holds no
      // data, only per-browser marks; set to "false" to make it 404.
      VITE_DEV_TOOLS: "true",
    },
  });

  return project("support-radar", { resources: [db, api, bot, simulator, web] });
});
