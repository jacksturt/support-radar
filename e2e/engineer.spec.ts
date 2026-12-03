// SR-066: /e-ticket turns an /engineer conversation into a ticket. Discord
// can't be driven from a test, so this records an /engineer thread the way the
// modal handler does and calls the bot's real saveThreadTicket() and
// fallbackDraft() (what /e-ticket does with Claude's draft, or without Claude)
// against the e2e database.
import { sql } from "./db.js";
import { E2E_DB } from "./db.js";
import { expect, openDashboard, panel, test } from "./helpers.js";

// Point the bot code at the e2e database before it's imported: the shared
// package loads .env, which never overrides a variable that's already set.
process.env.DATABASE_URL = E2E_DB;

test("SR-066 /e-ticket makes one 🛠 ticket from an /engineer thread, and running it again updates it", async ({ page }) => {
  const { db, schema } = await import("@radar/shared");
  const { saveThreadTicket } = await import("../apps/bot/src/tickets.js");
  const { fallbackDraft } = await import("../apps/bot/src/e-ticket.js");
  await openDashboard(page);
  const rows = panel(page).getByRole("button").filter({ hasText: /#\d+/ });
  await expect(rows).toHaveCount(5);

  // /engineer only opens the conversation: no ticket yet.
  const [thread] = await db
    .insert(schema.engineerThreads)
    .values({ threadId: "111111111111111111", authorId: "demo-powder", channelId: "demo-help", topic: "Postgres connections dropping every hour", project: "https://railway.com/project/example" })
    .returning();
  await page.waitForTimeout(300);
  await expect(rows).toHaveCount(5);

  // Without Claude, /e-ticket uses the topic and what the member said.
  const lines = [{ who: "member" as const, name: "powder", text: "Our app loses its Postgres connection roughly every hour.", at: new Date() }];
  const fallback = fallbackDraft(thread!, lines);
  expect(fallback).toMatchObject({ title: "Postgres connections dropping every hour", category: "other", priority: "medium" });
  expect(fallback.details).toContain("loses its Postgres connection");

  // Claude's draft: a new open ticket linked to the thread.
  const first = await db.transaction((tx) =>
    saveThreadTicket(tx, thread!, {
      title: "Postgres connections drop hourly",
      category: "database",
      priority: "high",
      summary: "The app loses its Postgres connection about every hour and reconnects after ~30s.",
      details: "Started after moving to the private network. Engineer asked for the connection string format.",
    }),
  );
  expect(first.created).toBe(true);
  expect((await sql<{ ticket_id: number }>("select ticket_id from engineer_threads where thread_id = '111111111111111111'"))[0]!.ticket_id).toBe(first.ticketId);

  const row = rows.filter({ hasText: "Postgres connections drop hourly" });
  await expect(row).toContainText("🛠 ENGINEER");
  await row.click();
  const drawer = page.locator("aside").filter({ has: page.getByRole("heading", { name: "Postgres connections drop hourly" }) });
  await expect(drawer.getByText(/From an \/engineer conversation/)).toBeVisible();
  await expect(drawer.getByText("Engineer asked for the connection string format.", { exact: false })).toBeVisible();
  await expect(drawer.getByText("Project: https://railway.com/project/example")).toBeVisible();
  await expect(drawer.getByRole("link", { name: "Open the conversation ↗", exact: true })).toHaveAttribute("href", /\/111111111111111111$/);
  await expect(drawer.getByText("✓ Thread open in Discord")).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();

  // Running /e-ticket again updates the same ticket rather than adding one.
  const again = await db.query.engineerThreads.findFirst({ where: (t, { eq }) => eq(t.threadId, "111111111111111111") });
  const second = await db.transaction((tx) =>
    saveThreadTicket(tx, again!, { title: "Postgres drops fixed by pool settings", category: "database", priority: "low", summary: "Solved: idle timeout on the pool.", details: "Set idleTimeoutMillis below the proxy's timeout." }),
  );
  expect(second).toEqual({ ticketId: first.ticketId, created: false });
  await expect(rows).toHaveCount(6);
  await expect(rows.filter({ hasText: "Postgres drops fixed by pool settings" })).toContainText("🛠 ENGINEER");
});

// No pool.end() here: specs run in one worker and share the imported pool, so
// ending it would break later specs that call bot code (history.spec.ts).
// Playwright tears the worker down when the run ends.
