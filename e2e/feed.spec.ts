// SR-001 – SR-006: loading, channels and the live feed. See TESTING.md.
import { postMessage } from "./db.js";
import { expect, openDashboard, test } from "./helpers.js";

test("SR-001 dashboard loads and the live stream connects", async ({ page }) => {
  await openDashboard(page);
  await expect(page.getByText("Support Radar").first()).toBeVisible();
});

test("SR-002 channels are listed under their categories and #help is selected by default", async ({ page }) => {
  await openDashboard(page);
  const nav = page.locator("nav:visible").first();
  await expect(nav.getByText("🛟 Support")).toBeVisible();
  await expect(nav.getByText("💬 Community")).toBeVisible();
  for (const name of ["help", "deployments", "general"]) await expect(nav.getByRole("button", { name: new RegExp(`${name}$`) })).toBeVisible();
  await expect(page.locator("main").getByText("help", { exact: true })).toBeVisible();
  await expect(page.getByText(/^hi all! how do i connect my node app/)).toBeVisible();
});

test("SR-003 messages show their analysis: intent, bad-actor labels and ticket link", async ({ page }) => {
  await openDashboard(page);
  const feed = page.locator("main");
  await expect(feed.getByText("question", { exact: true }).first()).toBeVisible();
  await expect(feed.getByText(/Scammer/).first()).toBeVisible();
  await expect(feed.getByRole("button", { name: "🎫 ticket #1" })).toBeVisible();
});

test("SR-004 the ticket link opens the ticket with its summary, source message and checked answers", async ({ page }) => {
  await openDashboard(page);
  await page.getByRole("button", { name: "🎫 ticket #1" }).click();
  const drawer = page.locator("aside").filter({ has: page.getByRole("heading", { name: "Connecting app to Postgres" }) });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByText("New user unsure how to wire DATABASE_URL")).toBeVisible();
  await expect(drawer.getByText("how do i connect my node app to the postgres")).toBeVisible();
  await expect(drawer.getByText("just paste the public postgres url")).toBeVisible();
  await expect(drawer.getByText("Committing credentials leaks them")).toBeVisible();
  await drawer.getByRole("button", { name: "Close", exact: true }).click();
  await expect(drawer).toBeHidden();
});

test("SR-005 switching channels shows that channel's messages", async ({ page }) => {
  await openDashboard(page);
  await page.locator("nav:visible").first().getByRole("button", { name: /general$/ }).click();
  await expect(page.getByText("$MOONBAG launching NOW").first()).toBeVisible();
  await expect(page.getByText(/^hi all! how do i connect my node app/)).toBeHidden();
});

test("SR-006 a new message streams in live without a reload", async ({ page }) => {
  await openDashboard(page);
  const text = `live e2e message ${Date.now()}`;
  await postMessage({ channel: "demo-help", author: "demo-priya", content: text, intent: "chitchat" });
  await expect(page.getByText(text)).toBeVisible();
});
