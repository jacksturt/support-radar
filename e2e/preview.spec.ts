// SR-086: PR (preview) environments copy production's services and variables,
// including the Discord token. liveIntegrations() keeps the bot, the persona
// simulator and Linear sync off there unless explicitly overridden.
import { expect, test } from "./helpers.js";

test("SR-086 Discord and Linear only run in production (or locally), unless LIVE_INTEGRATIONS overrides", async () => {
  const { liveIntegrations, railwayEnvironment } = await import("@radar/shared");
  const saved = { name: process.env.RAILWAY_ENVIRONMENT_NAME, live: process.env.LIVE_INTEGRATIONS };
  const run = (name: string | undefined, live?: string) => {
    if (name === undefined) delete process.env.RAILWAY_ENVIRONMENT_NAME;
    else process.env.RAILWAY_ENVIRONMENT_NAME = name;
    if (live === undefined) delete process.env.LIVE_INTEGRATIONS;
    else process.env.LIVE_INTEGRATIONS = live;
    return liveIntegrations();
  };
  try {
    expect(run(undefined)).toBe(true); // local dev
    expect(railwayEnvironment()).toBeNull();
    expect(run("production")).toBe(true);
    expect(run("support-radar-pr-12")).toBe(false);
    expect(railwayEnvironment()).toBe("support-radar-pr-12");
    expect(run("staging")).toBe(false);
    expect(run("staging", "on")).toBe(true); // its own Discord app and Linear team
    expect(run("production", "off")).toBe(false);
  } finally {
    run(saved.name, saved.live);
  }
});
