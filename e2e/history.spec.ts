// SR-071: edit and delete history. The edit and delete go through the bot's
// real ingestEdit()/ingestDelete() (what the Discord MessageUpdate and
// MessageDelete handlers call) against the e2e database; Discord itself can't
// be driven from a test.
import type { Message } from "discord.js";
import { E2E_DB, sql } from "./db.js";
import { expect, openDashboard, panel, test, unlockAdmin } from "./helpers.js";

// Point the bot code at the e2e database before it's imported.
process.env.DATABASE_URL = E2E_DB;

/** The parts of a discord.js Message that ingestEdit reads. */
const fakeEdit = (discordId: string, authorId: string, content: string) =>
  ({ id: discordId, content, attachments: new Map(), stickers: new Map(), editedAt: new Date(), author: { id: authorId } }) as unknown as Message;

test("SR-071 an edited message keeps its earlier versions; moderators see them with their verdicts", async ({ page }) => {
  await openDashboard(page);
  await page.locator("nav:visible").first().getByRole("button", { name: /general$/ }).click();
  // Seed: sparticus-a-spammer posted a fake Nitro link, it was flagged, then they edited it to "gm everyone".
  const edited = page.getByRole("button", { name: "(edited)" });
  await expect(page.getByText("gm everyone ☀️")).toBeVisible();
  await expect(page.getByText(/dlscord-gift/)).toHaveCount(0);

  // Without the moderator token the history stays closed.
  await edited.click();
  const dialog = page.getByRole("dialog", { name: "Message history" });
  await expect(dialog.getByText(/for moderators/)).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();

  await unlockAdmin(page);
  await expect(page.getByText("Signed in as Admin token")).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await edited.click();
  await expect(dialog.locator('[data-version="1"]')).toContainText("dlscord-gift.com/railway");
  await expect(dialog.locator('[data-version="1"]')).toContainText("Scammer");
  await expect(dialog.locator('[data-version="2"]')).toContainText("Current");
  await expect(dialog.locator('[data-version="2"]')).toContainText("gm everyone");
  await expect(dialog.getByText(/A flagged version was edited away/)).toBeVisible();
});

test("SR-071 editing or deleting a flagged message saves the old text and adds risk once", async ({ page }) => {
  const { ingestEdit, ingestDelete } = await import("../apps/bot/src/ingest.js");
  await openDashboard(page);
  await unlockAdmin(page);
  await expect(page.getByText("Signed in as Admin token")).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  const [troll] = await sql<{ discord_id: string; id: string }>("select discord_id, id from messages where author_id = 'demo-trinny'");
  const riskEvents = async () => (await sql("select labels from risk_events where message_id = $1", [troll!.id])).map((r) => r.labels.join());

  // The troll edits their flagged insult into an apology. 21 + 8 (edited after flag) tips them over 25.
  await ingestEdit(fakeEdit(troll!.discord_id, "demo-trinny", "sorry, wrong channel"), { selfId: "bot" });
  await expect(page.getByText("sorry, wrong channel")).toBeVisible();
  await expect(page.getByText(/imagine not knowing/)).toHaveCount(0);
  // An update that doesn't change the text (Discord fires these for embeds) saves nothing.
  await ingestEdit(fakeEdit(troll!.discord_id, "demo-trinny", "sorry, wrong channel"), { selfId: "bot" });
  expect((await sql("select count(*)::int as n from message_revisions where message_id = $1", [troll!.id]))[0]!.n).toBe(1);
  // A second edit is history too, but the risk is added once per message.
  await ingestEdit(fakeEdit(troll!.discord_id, "demo-trinny", "sorry, wrong channel!!"), { selfId: "bot" });
  expect(await riskEvents()).toEqual(["toxic,harassment", "edited_after_flag"]);

  await page.getByRole("button", { name: "(edited ×2)" }).click();
  const dialog = page.getByRole("dialog", { name: "Message history" });
  await expect(dialog.locator('[data-version="1"]')).toContainText("imagine not knowing");
  await expect(dialog.locator('[data-version="1"]')).toContainText("Mean");
  await expect(dialog.locator('[data-version="2"]')).toContainText("sorry, wrong channel");
  await expect(dialog.locator('[data-version="3"]')).toContainText("Current");
  await page.keyboard.press("Escape");

  // Then deletes it. The feed says "message deleted"; moderators can still read it.
  await ingestDelete({ id: troll!.discord_id } as Message);
  await page.getByRole("button", { name: "message deleted" }).click();
  await expect(dialog.locator('[data-version="3"]')).toContainText("Final version");
  await expect(dialog.locator('[data-version="3"]')).toContainText(/deleted/);
  await expect(dialog.locator('[data-version="3"]')).toContainText("sorry, wrong channel!!");
  expect(await riskEvents()).toEqual(["toxic,harassment", "edited_after_flag", "deleted_after_flag"]);
  await page.keyboard.press("Escape");

  // Now over 25: flagged, with the behavior signals on their profile.
  await page.getByRole("button", { name: /^Bad actors/ }).click();
  await panel(page).getByRole("button", { name: /trinny-a-troll/ }).click();
  const profile = page.getByRole("complementary", { name: "Profile: trinny-a-troll" });
  await expect(profile.getByText("FLAGGED", { exact: true })).toBeVisible();
  await expect(profile.getByText("Edited after flag")).toBeVisible();
  await expect(profile.getByText("Deleted after flag")).toBeVisible();
});
