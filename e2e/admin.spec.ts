// SR-012 – SR-018: moderator actions behind ADMIN_TOKEN. The bot isn't running
// in these tests, so Discord-side actions (threads, timeouts) are checked up
// to the point where they're queued for the bot. See TESTING.md.
import { expect, openDashboard, panel, test, unlockAdmin } from "./helpers.js";

test("SR-012 a wrong moderator token is rejected", async ({ page }) => {
  await openDashboard(page);
  await unlockAdmin(page, "not-the-token");
  await expect(page.getByText(/Unlocks ticket threads/)).toBeVisible();
  await expect(page.getByText("✓ Moderator actions unlocked.")).toBeHidden();
});

test("SR-013 the right token unlocks moderator actions and is remembered", async ({ page }) => {
  await openDashboard(page);
  await unlockAdmin(page);
  await expect(page.getByText("✓ Moderator actions unlocked.")).toBeVisible();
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
  await panel(page).getByRole("button", { name: "Timeout 10m" }).first().click();
  await panel(page).getByRole("button", { name: "Audit" }).click();
  await expect(panel(page).getByText("Timeout Railway Support")).toBeVisible();
});
