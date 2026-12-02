import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Load the repo-root .env in local dev. On Railway, variables come from the
// service config and there is no .env file, so this is a no-op.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const envFile = path.join(root, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}

export function optionalEnv(name: string, fallback = ""): string {
  return process.env[name] || fallback;
}

/** The Railway environment this process runs in ("production", "pr-12", "staging"…), or null when not on Railway. */
export const railwayEnvironment = (): string | null => process.env.RAILWAY_ENVIRONMENT_NAME || null;

/**
 * Whether this process may touch the real outside world: log in to Discord
 * (bot, persona simulator) and write to Linear. True in production and off
 * Railway (local dev); false in PR and other preview environments, which copy
 * production's services and variables. A second bot on the same token would
 * take over production's gateway session, and a preview's tickets would file
 * duplicate Linear issues. LIVE_INTEGRATIONS=on overrides it for an
 * environment with its own Discord app and Linear team.
 */
export function liveIntegrations(): boolean {
  const override = optionalEnv("LIVE_INTEGRATIONS");
  if (override) return override === "on";
  const env = railwayEnvironment();
  return env === null || env === "production";
}

/** Keep a process alive doing nothing, so Railway shows it healthy instead of crash-looping. */
export function idleForever(reason: string): Promise<never> {
  console.log(`[idle] ${reason}`);
  setInterval(() => {}, 1 << 30);
  return new Promise<never>(() => {});
}
