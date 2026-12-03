// SR-079 – SR-081: self-serve help, /ticket requests and organisations.
// Discord can't be driven from a test, so the bot's real functions (findHelp,
// answerHelp, createRequestTicket, recordOffer) run against the e2e database, and the
// dashboard is checked for what they produce.
import { sql } from "./db.js";
import { E2E_DB } from "./db.js";
import { expect, openDashboard, panel, test, unlockAdmin } from "./helpers.js";

// Point the bot code at the e2e database before it's imported.
process.env.DATABASE_URL = E2E_DB;

test("SR-079 matchDocs picks Railway docs pages by keyword, and nothing for small talk", async () => {
  const { matchDocs } = await import("@radar/shared");
  const titles = (text: string, category: string) => matchDocs(text, category).map((d) => d.title);
  expect(titles("Connecting app to Postgres: where does DATABASE_URL go?", "database")[0]).toBe("PostgreSQL");
  expect(titles("Production 502s after deploy", "deploy")).toEqual(["Application failed to respond (502)"]);
  expect(titles("Duplicate Pro plan charge on my invoice", "billing").sort()).toEqual(["Plans", "Understanding your bill"]);
  expect(titles("thanks everyone, have a good weekend", "other")).toEqual([]);
  for (const d of matchDocs("postgres variables domain 502 build docker volume cron logs plan bill region cli", "deploy", 99)) expect(d.url).toMatch(/^https:\/\/docs\.railway\.com\//);
});

test("SR-079 the bot's offer shows on the ticket, and \"I still need help\" escalates it and notifies", async ({ page }) => {
  const { db } = await import("@radar/shared");
  const { findHelp, answerHelp } = await import("../apps/bot/src/self-serve.js");

  // An earlier correct answer to a similar question is found, alongside the docs.
  const [t1] = await sql<{ id: number; title: string; summary: string; category: string }>("select id, title, summary, category from tickets where title = 'Connecting app to Postgres'");
  const help = await findHelp(t1!);
  expect(help.docs.map((d) => d.title)).toContain("PostgreSQL");
  expect(help.answers.length).toBeGreaterThan(0);
  expect(help.answers[0]!.url).toMatch(/^https:\/\/discord\.com\/channels\//);

  // The seed has the offer made on #1: the row and the drawer show it.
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
  const row = panel(page).getByRole("button").filter({ hasText: "Connecting app to Postgres" });
  await expect(row).toContainText("📚 docs sent");
  await row.click();
  const drawer = page.getByRole("region", { name: "Self-serve help" });
  await expect(drawer.getByRole("link", { name: /PostgreSQL/ })).toHaveAttribute("href", "https://docs.railway.com/databases/postgresql");
  await page.getByRole("button", { name: "Close", exact: true }).click();

  // The asker clicks "I still need help": low → medium, marked, and a notification.
  await db.transaction((tx) => answerHelp(tx, t1!.id, "more"));
  await expect(row).toContainText("🙋 needs a human");
  await expect(row.getByText("medium", { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __notes: string[] }).__notes)).toContain("🙋 newton-a-newcomer still needs help");
  // Answering twice does nothing.
  expect(await db.transaction((tx) => answerHelp(tx, t1!.id, "solved"))).toBeNull();
});

test("SR-079 \"That solved it\" resolves the ticket", async ({ page }) => {
  const { db } = await import("@radar/shared");
  const { answerHelp } = await import("../apps/bot/src/self-serve.js");
  const [t1] = await sql<{ id: number }>("select id from tickets where title = 'Connecting app to Postgres'");
  await openDashboard(page);
  await db.transaction((tx) => answerHelp(tx, t1!.id, "solved"));
  await expect(panel(page).getByRole("button").filter({ hasText: "Connecting app to Postgres" })).toHaveCount(0);
  await panel(page).getByRole("button", { name: "Closed" }).click();
  await expect(panel(page).getByRole("button").filter({ hasText: "Connecting app to Postgres" })).toContainText("✅ self-served");
});

test("SR-080 a /ticket request is a ticket on the dashboard, with no thread until staff open one", async ({ page }) => {
  const { db } = await import("@radar/shared");
  const { createRequestTicket } = await import("../apps/bot/src/tickets.js");
  const { findHelp, recordOffer } = await import("../apps/bot/src/self-serve.js");
  await openDashboard(page);
  const id = await db.transaction((tx) =>
    createRequestTicket(tx, { authorId: "demo-powder", channelId: "demo-help", title: "Volume files disappear after redeploy", category: "deploy", priority: "medium", summary: "Uploads written to /data are gone after each deploy." }),
  );
  // The help went in the member's private reply, which has no link.
  const help = await findHelp({ id, title: "Volume files disappear after redeploy", summary: "Uploads written to /data are gone after each deploy.", category: "deploy" });
  expect(help.docs.length).toBeGreaterThan(0);
  await recordOffer(id, help, null);

  const row = panel(page).getByRole("button").filter({ hasText: "Volume files disappear after redeploy" });
  await expect(row).toContainText("📚 docs sent");
  await expect(row).not.toContainText("● thread open");
  await row.click();
  await expect(page.getByText("Uploads written to /data are gone after each deploy.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Open ticket thread in Discord" })).toBeVisible();
});

test("SR-081 organisations: tickets show the org, the drawer lists the org's other tickets, and a moderator can set it or pick an existing one", async ({ page }) => {
  await openDashboard(page);
  // Seed: Founder Fred and newton are both at Acme Rockets.
  const fred = panel(page).getByRole("button").filter({ hasText: "Production 502s after deploy" });
  await expect(fred).toContainText("🏢 Acme Rockets");
  await fred.click();
  const org = page.getByRole("region", { name: "Same organisation" });
  await expect(org).toContainText("🏢 Acme Rockets");
  await org.getByRole("button", { name: /Connecting app to Postgres/ }).click();
  await expect(page.getByRole("heading", { name: "Connecting app to Postgres" })).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();

  // A moderator puts the troll in an org from their profile.
  await unlockAdmin(page);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await panel(page).getByRole("button", { name: /^Bad actors/ }).click();
  await panel(page).locator("div.border-b").filter({ hasText: "trinny-a-troll" }).getByTitle(/Open profile/).click();
  const profile = page.getByRole("complementary", { name: "Profile: trinny-a-troll" });
  await profile.getByRole("button", { name: "Set", exact: true }).click();
  // Typing part of an existing org, in any case, offers it in its existing spelling.
  const box = profile.getByPlaceholder("e.g. Acme Rockets");
  await box.fill("acme");
  const existing = profile.getByRole("group", { name: "Existing organisations" });
  await existing.getByRole("button", { name: "Acme Rockets", exact: true }).click();
  await expect(box).toHaveValue("Acme Rockets");
  await profile.getByRole("button", { name: "Save", exact: true }).click();
  await expect(profile.getByLabel("Organisation", { exact: true })).toContainText("Acme Rockets");
  expect((await sql<{ org: string }>("select org from authors where id = 'demo-trinny'"))[0]!.org).toBe("Acme Rockets");

  // A new name still works, and nothing is offered when nothing matches.
  await profile.getByRole("button", { name: "Change", exact: true }).click();
  await box.fill("Grief Inc");
  await expect(existing).toHaveCount(0);
  await profile.getByRole("button", { name: "Save", exact: true }).click();
  await expect(profile.getByLabel("Organisation", { exact: true })).toContainText("Grief Inc");
  expect((await sql<{ org: string }>("select org from authors where id = 'demo-trinny'"))[0]!.org).toBe("Grief Inc");

  // Typing an existing org in another case, without the chip, saves the existing spelling.
  await profile.getByRole("button", { name: "Change", exact: true }).click();
  await box.fill("acme rockets");
  await profile.getByRole("button", { name: "Save", exact: true }).click();
  await expect(profile.getByLabel("Organisation", { exact: true })).toContainText("Acme Rockets");
  expect((await sql<{ org: string }>("select org from authors where id = 'demo-trinny'"))[0]!.org).toBe("Acme Rockets");
});
