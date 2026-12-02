// SR-088: "⛔ Banned" follows Discord. The bot records an unban when Discord
// lifts a ban and a rejoin when a banned member comes back; the dashboard
// clears the chip, audits both, and a rejoin notifies. Discord can't be driven
// from a test, so the bot's real recordUnban/recordRejoin run against the e2e
// database (the Discord events themselves are SR-089).
import { sql, E2E_DB } from "./db.js";
import { expect, openDashboard, panel, test, unlockAdmin } from "./helpers.js";

process.env.DATABASE_URL = E2E_DB;

async function banDone(authorId: string) {
  const [row] = await sql<{ id: number }>("insert into mod_actions (type, target_author_id, status, result, completed_at) values ('ban', $1, 'done', 'banned', now()) returning id", [authorId]);
  await sql("insert into events (type, ref_id) values ('mod_action.changed', $1)", [String(row!.id)]);
}

test("SR-088 an unban or a rejoin in Discord clears ⛔ Banned, is audited, and a rejoin notifies", async ({ page }) => {
  const { recordUnban, recordRejoin } = await import("../apps/bot/src/bans.js");
  await page.addInitScript(() => localStorage.setItem("radar.notify", JSON.stringify({ enabled: true })));
  await page.addInitScript(() => {
    (window as unknown as { __notes: string[] }).__notes = [];
    class N {
      static permission = "granted";
      static requestPermission = async () => "granted";
      onclick = null;
      constructor(title: string) {
        (window as unknown as { __notes: string[] }).__notes.push(title);
      }
      close() {}
    }
    (window as unknown as { Notification: unknown }).Notification = N;
  });
  await openDashboard(page);
  await unlockAdmin(page);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await panel(page).getByRole("button", { name: /^Bad actors/ }).click();
  const row = panel(page).locator("div.border-b").filter({ hasText: "sparticus-a-spammer" });

  // Never banned: nothing to record.
  expect(await recordUnban("demo-sparticus", "Unbanned in Discord")).toBeNull();
  expect(await recordRejoin("demo-sparticus")).toBeNull();

  // Banned from the dashboard, then unbanned in Discord.
  await banDone("demo-sparticus");
  await expect(row.getByText("⛔ Banned")).toBeVisible();
  expect(await recordUnban("demo-sparticus", "Unbanned in Discord")).not.toBeNull();
  await expect(row.getByText("⛔ Banned")).toBeHidden();
  await expect(row.getByRole("button", { name: "Timeout 10m" })).toBeVisible();
  // A second unban event changes nothing.
  expect(await recordUnban("demo-sparticus", "Unbanned in Discord")).toBeNull();

  // Banned again, and they rejoin (Discord only allows that once unbanned).
  await banDone("demo-sparticus");
  await expect(row.getByText("⛔ Banned")).toBeVisible();
  expect(await recordRejoin("demo-sparticus")).not.toBeNull();
  await expect(row.getByText("⛔ Banned")).toBeHidden();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __notes: string[] }).__notes)).toContain("⛔ sparticus-a-spammer rejoined after a ban");

  await panel(page).getByRole("button", { name: "Audit" }).click();
  await expect(panel(page).getByText("Unbanned: sparticus-a-spammer")).toBeVisible();
  await expect(panel(page).getByText("Rejoined after a ban: sparticus-a-spammer")).toBeVisible();
  await expect(panel(page).getByText("by Discord").first()).toBeVisible();
});
