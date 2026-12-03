// SR-024 – SR-026: Linear integration, dashboard side. Issue creation needs the
// real Linear API and is a manual check (SR-047); here a ticket is given a
// Linear issue directly and Linear's webhook is simulated with a real signature.
import { createHmac } from "node:crypto";
import { sql } from "./db.js";
import { API_URL, LINEAR_WEBHOOK_SECRET } from "./constants.js";
import { expect, openDashboard, panel, test } from "./helpers.js";

async function linkIssue(ticketId: number) {
  await sql(
    `update tickets set linear_issue_id = 'issue-e2e', linear_identifier = 'RAI-42', linear_url = 'https://linear.app/example/issue/RAI-42',
       linear_state_type = 'unstarted', linear_synced_messages = cardinality(message_ids) where id = $1`,
    [ticketId],
  );
  await sql("insert into events (type, ref_id) values ('ticket.changed', $1)", [String(ticketId)]);
}

function signed(stateType: string, opts: { secret?: string; timestamp?: number } = {}) {
  const body = JSON.stringify({ type: "Issue", action: "update", webhookTimestamp: opts.timestamp ?? Date.now(), data: { id: "issue-e2e", state: { type: stateType } } });
  const signature = createHmac("sha256", opts.secret ?? LINEAR_WEBHOOK_SECRET).update(body).digest("hex");
  return { data: body, headers: { "content-type": "application/json", "linear-signature": signature } };
}

test("SR-024 tickets with a Linear issue show its identifier and link", async ({ page }) => {
  await openDashboard(page);
  await linkIssue(3);
  const row = panel(page).getByRole("button").filter({ hasText: "Production 502s after deploy" });
  await expect(row).toContainText("◆ RAI-42");
  await row.click();
  // The Linear app (linear://), with the website as "in browser" next to it (SR-101).
  await expect(page.getByRole("link", { name: /RAI-42 in Linear ↗/ })).toHaveAttribute("href", "linear://example/issue/RAI-42");
});

test("SR-025 moving the issue to Done in Linear resolves the ticket live; reopening brings it back", async ({ page, request }) => {
  await openDashboard(page);
  await linkIssue(3);
  expect((await request.post(`${API_URL}/webhooks/linear`, signed("completed"))).status()).toBe(200);
  await expect(panel(page).getByText("Production 502s after deploy")).toBeHidden();
  await panel(page).getByRole("button", { name: "Closed" }).click();
  await expect(panel(page).getByText("Production 502s after deploy")).toBeVisible();

  expect((await request.post(`${API_URL}/webhooks/linear`, signed("started"))).status()).toBe(200);
  await panel(page).getByRole("button", { name: "Active" }).click();
  await expect(panel(page).getByText("Production 502s after deploy")).toBeVisible();
});

test("SR-026 webhooks with a bad signature or an old timestamp are rejected", async ({ request }) => {
  await linkIssue(3);
  expect((await request.post(`${API_URL}/webhooks/linear`, signed("completed", { secret: "wrong" }))).status()).toBe(401);
  expect((await request.post(`${API_URL}/webhooks/linear`, signed("completed", { timestamp: Date.now() - 10 * 60_000 }))).status()).toBe(401);
  const [t] = await sql<{ status: string }>("select status from tickets where id = 3");
  expect(t!.status).toBe("suggested");
});
