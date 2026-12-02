// SR-012 – SR-018: moderator actions behind ADMIN_TOKEN. The bot isn't running
// in these tests, so Discord-side actions (threads, timeouts) are checked up
// to the point where they're queued for the bot. See TESTING.md.
import { sql } from "./db.js";
import { expect, openDashboard, panel, test, unlockAdmin } from "./helpers.js";

test("SR-012 a wrong moderator token is rejected", async ({ page }) => {
  await openDashboard(page);
  await unlockAdmin(page, "not-the-token");
  await expect(page.getByText(/Discord sign-in isn't set up in this environment/)).toBeVisible();
  await expect(page.getByText("Signed in as Admin token")).toBeHidden();
});

test("SR-013 the right token unlocks moderator actions and is remembered", async ({ page }) => {
  await openDashboard(page);
  await unlockAdmin(page);
  await expect(page.getByText("Signed in as Admin token")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "⚙ Admin" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark resolved" })).toBeEnabled();
});

async function openTicket(page: import("@playwright/test").Page, title: string) {
  await panel(page).getByRole("button").filter({ hasText: title }).click();
  return page.locator("aside").filter({ has: page.getByRole("heading", { name: title }) });
}

test("SR-014 resolving a ticket moves it to Closed", async ({ page }) => {
  await openDashboard(page);
  await unlockAdmin(page);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  const drawer = await openTicket(page, "Duplicate Pro plan charge");
  await drawer.getByRole("button", { name: "Resolve" }).click();
  await expect(drawer.getByText("· resolved")).toBeVisible();
  await drawer.getByRole("button", { name: "Close", exact: true }).click();
  await expect(panel(page).getByText("Duplicate Pro plan charge")).toBeHidden();
  await panel(page).getByRole("button", { name: "Closed" }).click();
  await expect(panel(page).getByText("Duplicate Pro plan charge")).toBeVisible();
});

test("SR-015 dismissing a suggested ticket", async ({ page }) => {
  await openDashboard(page);
  await unlockAdmin(page);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  const drawer = await openTicket(page, "502 errors after deploy");
  await drawer.getByRole("button", { name: "Dismiss suggestion" }).click();
  await expect(drawer.getByText("· dismissed")).toBeVisible();
});

test("SR-016 resolving the incident removes the banner", async ({ page }) => {
  await openDashboard(page);
  await unlockAdmin(page);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Mark resolved" }).click();
  await expect(page.getByText("Possible incident: deploy")).toBeHidden();
});

test("SR-017 opening a Discord thread is queued for the bot and audited", async ({ page }) => {
  await openDashboard(page);
  await unlockAdmin(page);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  const drawer = await openTicket(page, "Production 502s after deploy");
  await drawer.getByRole("button", { name: "Open ticket thread in Discord" }).click();
  await expect(drawer.getByRole("button", { name: "Opening thread…" })).toBeVisible();
  await drawer.getByRole("button", { name: "Close", exact: true }).click();
  await panel(page).getByRole("button", { name: "Audit" }).click();
  await expect(panel(page).getByText("Open thread for ticket #3")).toBeVisible();
  await expect(panel(page).getByText("pending")).toBeVisible();
});

test("SR-018 timing out a bad actor is queued for the bot and audited", async ({ page }) => {
  await openDashboard(page);
  await unlockAdmin(page);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await panel(page).getByRole("button", { name: /^Bad actors/ }).click();
  await panel(page).locator("div.border-b").filter({ hasText: "scallywag-a-scammer" }).getByRole("button", { name: "Timeout 10m" }).click();
  // Queued for the bot: the button says so and can't be pressed twice.
  await expect(panel(page).getByRole("button", { name: "Timing out…" })).toBeDisabled();
  await panel(page).getByRole("button", { name: "Audit" }).click();
  await expect(panel(page).getByText("Timeout scallywag-a-scammer")).toBeVisible();
});

test("SR-018 the timeout button shows the bot's result: time left, or Discord's error and a retry", async ({ page }) => {
  await openDashboard(page);
  await unlockAdmin(page);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await panel(page).getByRole("button", { name: /^Bad actors/ }).click();
  await panel(page).locator("div.border-b").filter({ hasText: "scallywag-a-scammer" }).getByRole("button", { name: "Timeout 10m" }).click();
  await expect(panel(page).getByRole("button", { name: "Timing out…" })).toBeVisible();
  const [action] = await sql<{ id: number }>("select id from mod_actions where type = 'timeout' order by id desc limit 1");

  // Play the bot: Discord refuses (the bot's role is below the member's).
  await finishAction(action!.id, "failed", "Missing Permissions");
  await expect(panel(page).getByText("Failed: Missing Permissions")).toBeVisible();
  await panel(page).getByRole("button", { name: "Retry timeout" }).click();

  // The retry succeeds: the button becomes a countdown.
  await expect(panel(page).getByRole("button", { name: "Timing out…" })).toBeVisible();
  const [retry] = await sql<{ id: number }>("select id from mod_actions where type = 'timeout' order by id desc limit 1");
  await finishAction(retry!.id, "done", "timed out scallywag-a-scammer for 10m");
  await expect(panel(page).getByText("⏱ Timed out · 10m left")).toBeVisible();
  await expect(panel(page).getByRole("button", { name: "Timing out…" })).toBeHidden();
});

/** Do what the bot does when it finishes a moderator action: update the row and emit the event. */
async function finishAction(id: number, status: "done" | "failed", result: string) {
  await sql("update mod_actions set status = $2, result = $3, completed_at = now() where id = $1", [id, status, result]);
  await sql("insert into events (type, ref_id) values ('mod_action.changed', $1)", [String(id)]);
}
