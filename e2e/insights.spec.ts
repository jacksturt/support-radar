// SR-072 Helpers and SR-073 Trends. The seed has eight weeks of resolved
// tickets with checked community answers (scripts/seed-demo.ts): Priya's are
// reliably right, database questions keep coming back, and a networking docs
// fix 24 days ago cut that category's tickets.
import { sql } from "./db.js";
import { expect, openDashboard, panel, test, unlockAdmin } from "./helpers.js";

test("SR-072 Helpers ranks members by checked answers and suggests the Helper role", async ({ page }) => {
  await openDashboard(page);
  await panel(page).getByRole("button", { name: /^Helpers/ }).click();
  const p = panel(page);
  const rows = p.locator("div.border-b").filter({ has: page.getByTitle(/Open profile: their checked answers/) });
  await expect(rows.first()).toContainText("Priya");
  await expect(rows.first()).toContainText("SUGGESTED HELPER");
  // Alex's wrong answers outweigh the right ones: not listed at all.
  await expect(p.getByText("Alex", { exact: true })).toHaveCount(0);
  // Without the token the grant button is visible but disabled.
  await expect(rows.first().getByRole("button", { name: "⭐ Grant Helper role" })).toBeDisabled();

  // Their profile opens even though they aren't a bad actor, with the answers checked.
  await rows.first().getByTitle(/Open profile/).click();
  const profile = page.getByRole("complementary", { name: "Profile: Priya" });
  await expect(profile.getByText("Community answers checked")).toBeVisible();
  await expect(profile.getByText(/✅ 7 correct · ◐ 1 partly right · ⚠️ 0 wrong/)).toBeVisible();
  await expect(profile.getByText("helpfulness")).toBeVisible();
  await profile.getByRole("button", { name: "Close" }).click();

  // A moderator grants the role: queued for the bot, then the bot's result streams back.
  await unlockAdmin(page);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await rows.first().getByRole("button", { name: "⭐ Grant Helper role" }).click();
  await expect(rows.first().getByRole("button", { name: "Granting…" })).toBeDisabled();
  const [action] = await sql<{ id: number; type: string; params: { role: string } }>("select id, type, params from mod_actions where target_author_id = 'demo-priya'");
  expect(action).toMatchObject({ type: "grant_role", params: { role: "Helper" } });
  await sql("update mod_actions set status = 'done', result = 'gave Priya the Helper role', completed_at = now() where id = $1", [action!.id]);
  await sql("insert into events (type, ref_id) values ('mod_action.changed', $1)", [String(action!.id)]);
  await expect(rows.first().getByText("⭐ Helper role granted")).toBeVisible();
});

test("SR-073 Trends flags a repeat issue, shows what keeps coming up, and whether a fix worked", async ({ page }) => {
  await openDashboard(page);
  await panel(page).getByRole("button", { name: /^Trends/ }).click();
  const database = page.locator('[data-category="database"]');
  const networking = page.locator('[data-category="networking"]');

  // Database: 11 tickets in 30 days (threshold 8). First, flagged as a repeat issue.
  await expect(panel(page).locator("section[data-category]").first()).toHaveAttribute("data-category", "database");
  await expect(database).toContainText("11 in 30d · threshold 8");
  await expect(database).toContainText("Repeat issue");
  await expect(database).toContainText("postgres ×");
  await expect(database.getByRole("img", { name: /database tickets per week/ })).toBeVisible();

  // Networking: the docs fix 24 days ago cut tickets from 1.8 a week to 0.3.
  await expect(networking).toContainText("Fix shipped");
  await expect(networking).toContainText("1.8/week before → 0.3/week since (-83%, it's working)");

  // An example ticket opens it.
  await database.getByRole("button", { name: /Connecting app to Postgres/ }).click();
  await expect(page.getByRole("heading", { name: "Connecting app to Postgres" })).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();

  // A moderator records a fix for the database docs gap.
  await unlockAdmin(page);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await database.getByRole("button", { name: "+ Record a fix" }).click();
  await database.getByPlaceholder(/What changed/).fill("Rewrote the Postgres connection guide around reference variables");
  await database.getByRole("button", { name: "Save" }).click();
  await expect(database).toContainText("Fix shipped just now: Rewrote the Postgres connection guide");
});

test("SR-074 Trends shows human contact (IOPS): first reply time, answered within an hour, answers, resolutions, tickets avoided", async ({ page }) => {
  await openDashboard(page);
  await panel(page).getByRole("button", { name: /^Trends/ }).click();
  const card = page.getByRole("region", { name: "Human contact" });
  // From the seed, last 7 days: 10 tickets opened; 4 got a linked answer (after 4, 20, 20 and 20 minutes).
  await expect(card.getByTitle(/^Median time from a ticket opening/)).toContainText("20m");
  await expect(card.getByTitle(/^Of 10 tickets opened/)).toContainText("40%");
  // 4 checked answers in 7 days, 2 of them wrong; 5 tickets resolved.
  await expect(card.getByTitle("Checked community answers; 50% graded wrong")).toContainText("0.6");
  await expect(card.getByTitle("Tickets marked resolved")).toContainText("0.7");
  // The networking fix: (1.8 − 0.3) a week × ~3.4 weeks since.
  await expect(card.getByTitle(/^By 1 recorded fix/)).toContainText("~5");

  // A staff thread counts as a human response too: open one on #2 and it's answered within the hour.
  await sql("insert into mod_actions (type, ticket_id, status, result, completed_at) values ('open_thread', 2, 'done', 'opened thread', now())");
  await sql("insert into events (type, ref_id) values ('ticket.changed', '2')");
  await expect(card.getByTitle(/^Of 10 tickets opened/)).toContainText("50%");
});
