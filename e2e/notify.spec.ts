// SR-075: browser notifications. The real Notification API can't be observed
// from a test, so it's replaced before the page loads with a stand-in that
// records what would have been shown and grants permission when asked.
import { sql } from "./db.js";
import { expect, openDashboard, test } from "./helpers.js";

declare global {
  interface Window {
    __notes: { title: string; body: string; tag: string; click: () => void }[];
  }
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.__notes = [];
    class FakeNotification {
      static permission: NotificationPermission = "default";
      static requestPermission = async () => (FakeNotification.permission = "granted");
      onclick: (() => void) | null = null;
      constructor(title: string, opts: { body: string; tag: string }) {
        window.__notes.push({ title, body: opts.body, tag: opts.tag, click: () => this.onclick?.() });
      }
      close() {}
    }
    (window as unknown as { Notification: unknown }).Notification = FakeNotification;
  });
});

const titles = (page: import("@playwright/test").Page) => page.evaluate(() => window.__notes.map((n) => n.title));

test("SR-075 notifications: off until turned on, then fire for what changed, honour each toggle, and open the ticket", async ({ page }) => {
  await openDashboard(page);

  // Off by default: an urgent ticket arriving now says nothing.
  await sql("update tickets set priority = 'urgent', updated_at = now() where id = 2");
  await sql("insert into events (type, ref_id) values ('ticket.changed', '2')");
  await expect(page.getByRole("button").filter({ hasText: "Duplicate Pro plan charge" }).getByText("urgent", { exact: true })).toBeVisible();
  expect(await titles(page)).toEqual([]);

  // Turn on. Loading the page didn't replay old news (the seed's urgent ticket and incident).
  await page.getByRole("button", { name: "Notifications" }).click();
  const menu = page.getByRole("dialog", { name: "Notification settings" });
  await menu.getByRole("button", { name: "Turn on notifications" }).click();
  await expect(page.getByRole("button", { name: "Notifications" })).toHaveText("🔔");
  // Skip wrong answers.
  await menu.getByLabel(/Possibly wrong answers/).uncheck();
  await page.mouse.click(5, 300); // close the menu

  // A ticket raised to urgent notifies; a new wrong answer doesn't (toggled off).
  await sql("update tickets set answer_state = 'wrong_answer', updated_at = now() where id = 4");
  await sql("update tickets set priority = 'urgent', updated_at = now() where id = 5");
  await sql("insert into events (type, ref_id) values ('ticket.changed', '4'), ('ticket.changed', '5')");
  await expect.poll(() => titles(page)).toEqual(["Urgent: Healthchecks failing in us-west"]);

  // Bad actors need no ticket. A member back over the flag threshold notifies (the troll was at 21)...
  await sql("update authors set risk_score = 40, risk_updated_at = now() where id = 'demo-trinny'");
  await sql("insert into events (type, ref_id) values ('author.changed', 'demo-trinny')");
  await expect.poll(() => titles(page)).toContain("⚑ trinny-a-troll over the flag threshold");
  // ...and so does someone marked for the first time, even below the threshold.
  await sql("update authors set risk_score = 12, risk_updated_at = now(), label_counts = '{\"spam\": 1}' where id = 'demo-powder'");
  await sql("insert into events (type, ref_id) values ('author.changed', 'demo-powder')");
  await expect.poll(() => titles(page)).toContain("⚑ powder-a-poweruser marked: Spammer");
  // Risk going up again while already flagged doesn't repeat it.
  await sql("update authors set risk_score = 60, risk_updated_at = now() where id = 'demo-trinny'");
  await sql("insert into events (type, ref_id) values ('author.changed', 'demo-trinny')");
  await page.waitForTimeout(1000);
  expect((await titles(page)).filter((t) => t.startsWith("⚑ trinny"))).toHaveLength(1);

  // Clicking the urgent notification opens its ticket.
  await page.evaluate(() => window.__notes[0]!.click());
  await expect(page.getByRole("heading", { name: "Healthchecks failing in us-west" })).toBeVisible();

  // The choices are remembered in this browser.
  await page.reload();
  await page.getByRole("button", { name: "Notifications" }).click();
  await expect(menu.getByLabel(/Possibly wrong answers/)).not.toBeChecked();
  await expect(menu.getByLabel(/Urgent tickets/)).toBeChecked();
});
