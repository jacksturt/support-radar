// SR-007 – SR-011: the triage panel and incident banner, read-only. See TESTING.md.
import { sql } from "./db.js";
import { expect, openDashboard, panel, test } from "./helpers.js";

test("SR-007 tickets: urgent first, a scam aimed at the asker counts as high, a wrong answer leads only within its priority", async ({ page }) => {
  await openDashboard(page);
  const rows = panel(page).getByRole("button").filter({ hasText: /#\d+/ });
  await expect(rows).toHaveCount(5);
  // Seed: the fake "Railway Support" replied to Sam's question (#1, low) with a scam, which
  // raises #1 to the high level: below the urgent outage, above the other high tickets.
  await expect(rows.nth(0)).toContainText("Production 502s after deploy");
  await expect(rows.nth(0)).toContainText("URGENT", { ignoreCase: true });
  await expect(rows.nth(1)).toContainText("Connecting app to Postgres");
  await expect(rows.nth(1)).toContainText("🚨 SCAM");

  // A scam from outside this ticket's conversation (here, a day before it opened) doesn't count.
  // Then #1 is just a low ticket with a wrong answer: below urgent, high and medium,
  // but above another low ticket that was updated more recently.
  await sql("update messages set created_at = now() - interval '1 day' where author_id = 'demo-scam'");
  await sql("update tickets set priority = 'low' where id = 2");
  await sql("update tickets set updated_at = now() - interval '1 hour' where id = 1");
  await sql("insert into events (type, ref_id) values ('ticket.changed', '1'), ('ticket.changed', '2')");
  await expect(rows.nth(0)).toContainText("Production 502s after deploy");
  await expect(rows.nth(0)).not.toContainText("🚨");
  await expect(rows.nth(3)).toContainText("Connecting app to Postgres");
  await expect(rows.nth(3)).toContainText("possibly wrong answer");
  await expect(rows.nth(4)).toContainText("Duplicate Pro plan charge");
});

test("SR-008 the Closed filter starts empty", async ({ page }) => {
  await openDashboard(page);
  await panel(page).getByRole("button", { name: "Closed" }).click();
  await expect(page.getByText("No closed tickets.")).toBeVisible();
});

test("SR-009 bad actors are ranked by risk and the scammer is flagged", async ({ page }) => {
  await openDashboard(page);
  await panel(page).getByRole("button", { name: /^Bad actors/ }).click();
  const p = panel(page);
  await expect(p.getByText("Railway Support")).toBeVisible();
  await expect(p.getByText("FLAGGED")).toHaveCount(1);
  await expect(p.getByText("xX_grief_Xx")).toBeVisible();
  await expect(p.getByText("Moonbag")).toBeVisible();
  // Without the moderator token, actions are visible but disabled.
  await expect(p.getByRole("button", { name: "Timeout 10m" }).first()).toBeDisabled();
});

test("SR-010 the Unanswered tab surfaces the wrong answer and people still waiting", async ({ page }) => {
  await openDashboard(page);
  await panel(page).getByRole("button", { name: /^Unanswered/ }).click();
  const p = panel(page);
  await expect(p.getByText("Answered, but the answer looks wrong")).toBeVisible();
  await expect(p.getByText("Connecting app to Postgres")).toBeVisible();
  await expect(p.getByText(/waiting \d+m/).first()).toBeVisible();
});

test("SR-011 the incident banner shows when 3 people report deploy problems", async ({ page }) => {
  await openDashboard(page);
  await expect(page.getByText("Possible incident: deploy")).toBeVisible();
  await expect(page.getByText(/3 people reported deploy problems/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark resolved" })).toBeDisabled();
});
