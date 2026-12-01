// SR-066: /engineer requests reach the dashboard. Discord can't be driven from
// a test, so this calls the bot's real upsertEngineerTicket() (what the modal
// handler calls after opening the threads) against the e2e database.
import { E2E_DB } from "./db.js";
import { expect, openDashboard, panel, test } from "./helpers.js";

// Point the bot code at the e2e database before it's imported: the shared
// package loads .env, which never overrides a variable that's already set.
process.env.DATABASE_URL = E2E_DB;

test("SR-066 a /engineer request shows as a 🛠 ticket, merges into an open one, and leads its priority", async ({ page }) => {
  const { db } = await import("@radar/shared");
  const { upsertEngineerTicket } = await import("../apps/bot/src/tickets.js");
  await openDashboard(page);

  // powder-a-poweruser has no ticket yet: a new high-priority database ticket.
  const fresh = await db.transaction((tx) =>
    upsertEngineerTicket(tx, {
      authorId: "demo-powder",
      channelId: "demo-help",
      title: "Postgres connections dropping every hour",
      category: "database",
      priority: "high",
      details: "Our app loses its Postgres connection roughly every hour and reconnects after ~30s.",
      project: "https://railway.com/project/example",
      userThreadId: "111111111111111111",
      staffThreadId: "222222222222222222",
    }),
  );
  expect(fresh.created).toBe(true);

  // Founder Fred already has an open urgent deploy ticket (#3): the request merges into it.
  const merged = await db.transaction((tx) =>
    upsertEngineerTicket(tx, {
      authorId: "demo-fred",
      channelId: "demo-deployments",
      title: "Still 502ing",
      category: "deploy",
      priority: "high",
      details: "Rolled back twice, still down.",
      project: null,
      userThreadId: "333333333333333333",
      staffThreadId: "444444444444444444",
    }),
  );
  expect(merged).toEqual({ ticketId: 3, created: false });

  const rows = panel(page).getByRole("button").filter({ hasText: /#\d+/ });
  await expect(rows).toHaveCount(6);
  // Urgent #3 first (now 🛠, priority kept at urgent). At the high level: #1 (a scam aimed at
  // the asker counts as high, and scam beats engineer within a level), then the new 🛠 ticket,
  // then the other two high tickets.
  await expect(rows.nth(0)).toContainText("Production 502s after deploy");
  await expect(rows.nth(0)).toContainText("🛠 ENGINEER");
  await expect(rows.nth(0)).toContainText("URGENT", { ignoreCase: true });
  await expect(rows.nth(1)).toContainText("🚨 SCAM");
  await expect(rows.nth(2)).toContainText("Postgres connections dropping every hour");
  await expect(rows.nth(2)).toContainText("🛠 ENGINEER");

  await rows.nth(2).click();
  const drawer = page.locator("aside").filter({ has: page.getByRole("heading", { name: "Postgres connections dropping every hour" }) });
  await expect(drawer.getByText(/Asked for an engineer with \/engineer/)).toBeVisible();
  await expect(drawer.getByText("Our app loses its Postgres connection")).toBeVisible();
  await expect(drawer.getByText("Project: https://railway.com/project/example")).toBeVisible();
  await expect(drawer.getByRole("link", { name: /Reply in their private thread/ })).toHaveAttribute("href", /\/111111111111111111$/);
  await expect(drawer.getByRole("link", { name: /Staff discussion/ })).toHaveAttribute("href", /\/222222222222222222$/);
  // The private thread is the ticket's Discord thread, so there's no "open thread" button.
  await expect(drawer.getByText("✓ Thread open in Discord")).toBeVisible();
});

// No pool.end() here: specs run in one worker and share the imported pool, so
// ending it would break later specs that call bot code (history.spec.ts).
// Playwright tears the worker down when the run ends.
