// SR-076 – SR-077, SR-094: banning, timeout lengths, a message to the member,
// the profile's moderation box, and the same box under a 🚨 ticket's scam message. The bot isn't running, so each action is checked up
// to the queued row, then the bot's result is written the way the bot does.
import { API_URL } from "./constants.js";
import { sql } from "./db.js";
import { ADMIN_TOKEN, expect, openDashboard, panel, test, unlockAdmin } from "./helpers.js";

async function finishAction(id: number, status: "done" | "failed", result: string) {
  await sql("update mod_actions set status = $2, result = $3, completed_at = now() where id = $1", [id, status, result]);
  await sql("insert into events (type, ref_id) values ('mod_action.changed', $1)", [String(id)]);
}

type Row = { id: number; type: string; target_author_id: string; params: Record<string, unknown> };
const newestAction = async () => (await sql<Row>("select id, type, target_author_id, params from mod_actions order by id desc limit 1"))[0]!;

async function badActors(page: import("@playwright/test").Page) {
  await openDashboard(page);
  await unlockAdmin(page);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await panel(page).getByRole("button", { name: /^Bad actors/ }).click();
}

test("SR-076 Ban asks to confirm, is queued for the bot and audited, then replaces the timeout button", async ({ page }) => {
  await badActors(page);
  const row = panel(page).locator("div.border-b").filter({ hasText: "scallywag-a-scammer" });

  // One click only arms it.
  await row.getByRole("button", { name: "Ban", exact: true }).click();
  await expect(row.getByRole("button", { name: "Confirm ban?" })).toBeVisible();
  expect((await sql("select 1 from mod_actions where type = 'ban'")).length).toBe(0);

  // The second click sends it.
  await row.getByRole("button", { name: "Confirm ban?" }).click();
  await expect(row.getByRole("button", { name: "Banning…" })).toBeDisabled();
  const action = await newestAction();
  expect(action).toMatchObject({ type: "ban", target_author_id: "demo-scallywag" });

  // Discord refuses, then the retry succeeds.
  await finishAction(action.id, "failed", "Missing Permissions");
  await expect(row.getByText("Ban failed: Missing Permissions")).toBeVisible();
  await row.getByRole("button", { name: "Retry ban" }).click();
  await row.getByRole("button", { name: "Confirm ban?" }).click();
  await finishAction((await newestAction()).id, "done", "banned scallywag-a-scammer");
  await expect(row.getByText("⛔ Banned")).toBeVisible();
  await expect(row.getByRole("button", { name: "Timeout 10m" })).toBeHidden();

  await panel(page).getByRole("button", { name: "Audit" }).click();
  await expect(panel(page).getByText("Ban scallywag-a-scammer").first()).toBeVisible();
});

test("SR-077 the profile's Moderate box: pick timeout, ban or Helper, a timeout length, an optional message, then Send", async ({ page }) => {
  await badActors(page);
  await panel(page).locator("div.border-b").filter({ hasText: "scallywag-a-scammer" }).getByTitle(/Open profile/).click();
  const profile = page.getByRole("complementary", { name: "Profile: scallywag-a-scammer" });
  const box = profile.getByRole("region", { name: "Moderate" });
  const actions = box.getByRole("radiogroup", { name: "Action" });

  // Three options in a row; nothing to send until one is picked.
  await expect(actions.getByRole("radio")).toHaveText(["⏱ Timeout", "⛔ Ban", "⭐ Helper"]);
  await expect(box.getByRole("button", { name: "Send" })).toBeDisabled();

  // Timeout for 1 hour, with a message.
  await actions.getByRole("radio", { name: "⏱ Timeout" }).click();
  await expect(box.getByRole("combobox")).toHaveValue("10");
  await expect(box.getByRole("combobox").locator("option")).toHaveText(["1m", "5m", "10m", "30m", "1h", "6h", "24h", "1 week"]);
  await box.getByRole("combobox").selectOption({ label: "1h" });
  await box.getByLabel(/Message to scallywag-a-scammer/).fill("Please stop posting gift links.");
  await box.getByRole("button", { name: "Time out for 1h" }).click();
  await expect(box.getByRole("button", { name: "Timing out…" })).toBeDisabled();
  const timeout = await newestAction();
  expect(timeout).toMatchObject({ type: "timeout", target_author_id: "demo-scallywag", params: { minutes: 60, message: "Please stop posting gift links." } });
  await finishAction(timeout.id, "done", "timed out scallywag-a-scammer for 1h; DM sent");
  await expect(box.getByText("⏱ Timed out · 60m left")).toBeVisible();

  // Helper, without a message: no message is stored.
  await actions.getByRole("radio", { name: "⭐ Helper" }).click();
  await box.getByRole("button", { name: "Grant Helper role" }).click();
  const grant = await newestAction();
  expect(grant).toMatchObject({ type: "grant_role", params: { role: "Helper" } });
  expect(grant.params.message).toBeUndefined();
  await finishAction(grant.id, "failed", "Missing Permissions");
  await expect(box.getByText("⭐ Helper failed: Missing Permissions")).toBeVisible();

  // Ban from the profile asks to confirm too, then the other options are off.
  await actions.getByRole("radio", { name: "⛔ Ban" }).click();
  await box.getByRole("button", { name: "Ban scallywag-a-scammer" }).click();
  await box.getByRole("button", { name: "Confirm: ban scallywag-a-scammer?" }).click();
  const ban = await newestAction();
  expect(ban.type).toBe("ban");
  await finishAction(ban.id, "done", "banned scallywag-a-scammer");
  await expect(box.getByText("⛔ Banned")).toBeVisible();
  await expect(actions.getByRole("radio", { name: "⏱ Timeout" })).toBeDisabled();
  await expect(actions.getByRole("radio", { name: "⛔ Ban" })).toBeDisabled();
});

test("SR-094 a 🚨 ticket's scam alert has a Moderate box for the poster: timeout or ban only, admin-only", async ({ page }) => {
  const openScamTicket = async () => {
    await panel(page).getByRole("button").filter({ hasText: "Connecting app to Postgres" }).click();
    const drawer = page.locator("aside").filter({ has: page.getByRole("heading", { name: "Connecting app to Postgres" }) });
    return drawer.getByRole("region", { name: "Moderate" });
  };

  // Signed out: both options are there but off, and there's no Helper option.
  await openDashboard(page);
  let box = await openScamTicket();
  const actions = () => box.getByRole("radiogroup", { name: "Action" });
  await expect(actions().getByRole("radio")).toHaveText(["⏱ Timeout", "⛔ Ban"]);
  await expect(actions().getByRole("radio", { name: "⏱ Timeout" })).toBeDisabled();
  await expect(box.getByText("Unlock with the admin token to moderate.")).toBeVisible();
  await page.keyboard.press("Escape");

  // As admin: a 10m timeout with a message, aimed at the scam's poster.
  await unlockAdmin(page);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  box = await openScamTicket();
  await expect(actions().getByRole("radio")).toHaveText(["⏱ Timeout", "⛔ Ban"]);
  await actions().getByRole("radio", { name: "⏱ Timeout" }).click();
  await expect(box.getByRole("combobox")).toHaveValue("10");
  await box.getByLabel(/Message to scallywag-a-scammer/).fill("Impersonating staff is a timeout.");
  await box.getByRole("button", { name: "Time out for 10m" }).click();
  await expect(box.getByRole("button", { name: "Timing out…" })).toBeDisabled();
  const timeout = await newestAction();
  expect(timeout).toMatchObject({ type: "timeout", target_author_id: "demo-scallywag", params: { minutes: 10, message: "Impersonating staff is a timeout." } });
  await finishAction(timeout.id, "done", "timed out scallywag-a-scammer for 10m; DM sent");
  await expect(box.getByText("⏱ Timed out · 10m left")).toBeVisible();

  // Ban asks to confirm here too.
  await actions().getByRole("radio", { name: "⛔ Ban" }).click();
  await box.getByRole("button", { name: "Ban scallywag-a-scammer" }).click();
  await expect(box.getByRole("button", { name: "Confirm: ban scallywag-a-scammer?" })).toBeVisible();
  expect((await sql("select 1 from mod_actions where type = 'ban'")).length).toBe(0);
});

test("SR-077 the API rejects an over-long message and a timeout past Discord's 28 days", async ({ request }) => {
  const headers = { Authorization: `Bearer ${ADMIN_TOKEN}` };
  const url = `${API_URL}/api/authors/demo-trinny`;
  expect((await request.post(`${url}/timeout`, { headers, data: { minutes: 40_321 } })).status()).toBe(400);
  expect((await request.post(`${url}/ban`, { headers, data: { message: "x".repeat(1001) } })).status()).toBe(400);
});

test("SR-018 a browser clock a few seconds slow doesn't show more time left than the timeout's length", async ({ page }) => {
  await page.clock.install({ time: Date.now() - 5_000 });
  await badActors(page);
  const row = panel(page).locator("div.border-b").filter({ hasText: "trinny-a-troll" });
  await row.getByRole("button", { name: "Timeout 10m" }).click();
  await finishAction((await newestAction()).id, "done", "timed out trinny-a-troll for 10m");
  await expect(row.getByText("⏱ Timed out · 10m left")).toBeVisible();
});
