// SR-019 – SR-023, SR-029, SR-064, SR-093, SR-100: the phone layout (iPhone 13 viewport, touch). See TESTING.md.
import { sql } from "./db.js";
import { expect, openDashboard, panel, test } from "./helpers.js";

test("SR-019 nothing overflows sideways and the bottom bar is shown", async ({ page }) => {
  await openDashboard(page);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await expect(page.getByRole("button", { name: /Feed/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Triage/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Admin/ })).toBeInViewport();
});

test("SR-020 the bottom bar switches between the feed and triage", async ({ page }) => {
  await openDashboard(page);
  await expect(page.getByText(/^hi all! how do i connect my node app/)).toBeVisible();
  await page.getByRole("button", { name: /Triage/ }).click();
  await expect(page.getByText("Production 502s after deploy")).toBeVisible();
  await expect(page.getByText(/^hi all! how do i connect my node app/)).toBeHidden();
  await page.getByRole("button", { name: /Feed/ }).click();
  await expect(page.getByText(/^hi all! how do i connect my node app/)).toBeVisible();
});

test("SR-021 the channel drawer opens from the left and picking a channel closes it", async ({ page }) => {
  await openDashboard(page);
  await page.getByRole("button", { name: "Channels" }).click();
  const drawer = page.locator("nav[aria-hidden=false]");
  await expect(drawer.getByText("🛟 Support")).toBeInViewport();
  await drawer.getByRole("button", { name: /deployments$/ }).click();
  await expect(page.locator("nav[aria-hidden=true]")).toHaveCount(1);
  await expect(page.locator("main").getByText("deployments", { exact: true })).toBeVisible();
  await expect(page.getByText("our prod service is throwing 502s")).toBeVisible();
});

test("SR-022 #triage deep-links straight to the triage pane", async ({ page }) => {
  await openDashboard(page, "/#triage");
  await expect(page.getByText("Production 502s after deploy")).toBeVisible();
});

test("SR-022 #triage also works when the dashboard is already open, and the URL follows the pane", async ({ page }) => {
  await openDashboard(page, "/");
  const ticket = page.getByText("Production 502s after deploy");
  await expect(ticket).toBeHidden();
  // Following a link to /#triage in an open tab changes only the hash; there's no reload.
  await page.evaluate(() => (location.hash = "#triage"));
  await expect(ticket).toBeVisible();
  // Switching panes with the bottom bar updates the URL.
  await page.getByRole("button", { name: /^💬\s*Feed/ }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.getByRole("button", { name: /^🎫\s*Triage/ }).click();
  await expect(page).toHaveURL(/#triage$/);
});

test("SR-023 a ticket opens full-width over the triage pane", async ({ page }) => {
  await openDashboard(page, "/#triage");
  await page.getByRole("button").filter({ hasText: "Duplicate Pro plan charge" }).click();
  const heading = page.getByRole("heading", { name: "Duplicate Pro plan charge" });
  await expect(heading).toBeInViewport();
  const width = await page.locator("aside").filter({ has: heading }).evaluate((el) => el.getBoundingClientRect().width);
  expect(width).toBe(page.viewportSize()!.width);
});

test("SR-093 tapping an avatar in the feed opens the profile full width, and closing it returns to the feed", async ({ page }) => {
  await openDashboard(page);
  await page.locator("main").getByRole("button", { name: "Open newton-a-newcomer's profile" }).first().click();
  const profile = page.getByRole("complementary", { name: "Profile: newton-a-newcomer" });
  await expect(profile).toBeInViewport();
  const box = await profile.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(page.viewportSize()!.width - 1);
  await profile.getByRole("button", { name: "Close", exact: true }).click();
  await expect(profile).toHaveCount(0);
  await expect(page.getByText(/^hi all! how do i connect my node app/)).toBeVisible();
});

test("SR-093 on a phone, a name in a ticket opens the profile over it, and closing it shows the ticket again", async ({ page }) => {
  await openDashboard(page, "/#triage");
  await page.getByRole("button").filter({ hasText: "Duplicate Pro plan charge" }).click();
  const drawer = page.locator("aside").filter({ has: page.getByRole("heading", { name: "Duplicate Pro plan charge" }) });
  await drawer.getByRole("heading", { name: /^From fiona-a-feature-fan/ }).getByRole("button").click();
  const profile = page.getByRole("complementary", { name: "Profile: fiona-a-feature-fan" });
  await expect(profile).toBeInViewport();
  await profile.getByRole("button", { name: "Close", exact: true }).click();
  await expect(profile).toHaveCount(0);
  await expect(drawer.getByRole("heading", { name: "Duplicate Pro plan charge" })).toBeInViewport();
});

test("SR-100 on a phone, the ticket sort fits beside the filters and Newest reorders the cards", async ({ page }) => {
  await sql("update tickets set created_at = now() - (case id when 2 then 1 else 30 end) * interval '1 minute' where id <= 5");
  await openDashboard(page, "/#triage");
  const sort = page.getByLabel("Sort tickets");
  await expect(sort).toBeInViewport();
  await expect(page.getByRole("button", { name: "Closed", exact: true })).toBeInViewport();
  const rows = panel(page).getByRole("button").filter({ hasText: /#\d+/ });
  await expect(rows.first()).toContainText("Production 502s after deploy");
  await sort.selectOption("Newest");
  await expect(rows.first()).toContainText("Duplicate Pro plan charge");
  await page.getByRole("button", { name: "Closed", exact: true }).click();
  await expect(sort).toHaveValue("newest");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("SR-029 docs pages fit a phone screen", async ({ page }) => {
  for (const path of ["/docs", "/docs/streaming", "/docs/linear", "/docs/decisions"]) {
    await page.goto(path);
    await expect(page.locator("h1").first()).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
});

test("SR-064 on a phone, the QA checklist's steps open full width and wrap inside the screen", async ({ page }) => {
  await page.goto("/checklist");
  await expect(page.getByRole("heading", { name: "QA checklist" })).toBeVisible();
  // SR-026 has a long curl command and SR-031 a chrome:// URL: the widest unbroken text in the list.
  await page.getByRole("button", { name: "Expand all steps" }).click();
  await expect(page.locator('[data-item="SR-026"]').getByText(/curl -X POST/)).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  // The steps use the row's full width, not just the column beside the ✓ ✕ ! buttons.
  const row = await page.locator('[data-item="SR-031"]').boundingBox();
  const steps = await page.locator("#SR-031-steps").boundingBox();
  expect(steps!.width).toBeGreaterThan(row!.width * 0.9);
});
