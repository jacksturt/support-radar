// SR-093: anyone's profile opens from the feed (avatar or name) and from a
// name in the ticket drawer, not only from Bad actors and Helpers. Uses the
// fixed seed: powder-a-poweruser has no risk and no organisation; newton asks
// ticket #1 and fiona's wrong answer is on it.
import { sql } from "./db.js";
import { expect, openDashboard, panel, test, unlockAdmin } from "./helpers.js";

test("SR-093 a feed avatar opens an ordinary member's profile, and a moderator can set their organisation", async ({ page }) => {
  await openDashboard(page);
  await unlockAdmin(page);
  await page.getByRole("button", { name: "Close", exact: true }).click();

  const feed = page.locator("main");
  await feed.getByRole("button", { name: "Open powder-a-poweruser's profile" }).first().click();
  const profile = page.getByRole("complementary", { name: "Profile: powder-a-poweruser" });
  await expect(profile).toBeVisible();
  // No risk: a plain note instead of an empty chart, no empty "Flagged messages" section, history still there.
  await expect(profile.getByText("Nothing flagged, so no risk has been recorded.")).toBeVisible();
  await expect(profile.getByRole("img", { name: /Risk over time/ })).toHaveCount(0);
  await expect(profile.getByText(/^Flagged messages/)).toHaveCount(0);
  await expect(profile.getByText(/^All messages/)).toBeVisible();
  await expect(profile.getByText(/never share tokens, staff will never DM you first/)).toBeVisible();

  await expect(profile.getByLabel("Organisation")).toContainText("none");
  await profile.getByRole("button", { name: "Set", exact: true }).click();
  await profile.getByPlaceholder("e.g. Acme Rockets").fill("Powder Labs");
  await profile.getByRole("button", { name: "Save", exact: true }).click();
  await expect(profile.getByLabel("Organisation")).toContainText("Powder Labs");
  expect((await sql<{ org: string }>("select org from authors where id = 'demo-powder'"))[0]!.org).toBe("Powder Labs");
  // Tagging an org doesn't put them on the Bad actors list.
  await profile.getByRole("button", { name: "Close", exact: true }).click();
  await panel(page).getByRole("button", { name: /^Bad actors/ }).click();
  await expect(panel(page).getByText("powder-a-poweruser")).toHaveCount(0);

  // The name on a message card opens the profile too.
  await feed.getByRole("button", { name: "newton-a-newcomer", exact: true }).first().click();
  await expect(page.getByRole("complementary", { name: "Profile: newton-a-newcomer" })).toBeVisible();
});

test("SR-093 names in the ticket drawer open the asker's and an answerer's profile over the ticket", async ({ page }) => {
  await openDashboard(page);
  await panel(page).getByRole("button").filter({ hasText: "Connecting app to Postgres" }).click();
  const drawer = page.locator("aside").filter({ has: page.getByRole("heading", { name: "Connecting app to Postgres" }) });
  // The name in the "From …" heading.
  await drawer.getByRole("heading", { name: /^From newton-a-newcomer/ }).getByRole("button").click();
  const newton = page.getByRole("complementary", { name: "Profile: newton-a-newcomer" });
  await expect(newton).toBeVisible();
  await expect(newton.getByText(/hi all! how do i connect my node app/)).toBeVisible();
  await expect(newton.getByLabel("Organisation")).toContainText("Acme Rockets");
  // Closing the profile returns to the ticket underneath.
  await newton.getByRole("button", { name: "Close", exact: true }).click();
  await expect(newton).toHaveCount(0);
  await expect(drawer).toBeVisible();

  // The name on the asker's message card.
  await drawer.getByRole("listitem").filter({ hasText: "how do i connect my node app" }).getByRole("button", { name: "newton-a-newcomer", exact: true }).click();
  await expect(newton).toBeVisible();
  await newton.getByRole("button", { name: "Close", exact: true }).click();

  // Escape closes only the top panel: the profile, then the ticket.
  await drawer.getByRole("button", { name: "fiona-a-feature-fan", exact: true }).click();
  const fiona = page.getByRole("complementary", { name: "Profile: fiona-a-feature-fan" });
  await expect(fiona).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(fiona).toHaveCount(0);
  await expect(drawer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
});

test("SR-093 the asker's name on a ticket card opens their profile without opening the ticket", async ({ page }) => {
  await openDashboard(page);
  const card = panel(page).getByRole("listitem").filter({ hasText: "Duplicate Pro plan charge" });
  await card.getByRole("button", { name: "fiona-a-feature-fan", exact: true }).click();
  await expect(page.getByRole("complementary", { name: "Profile: fiona-a-feature-fan" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Duplicate Pro plan charge" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  // The rest of the card still opens the ticket.
  await card.getByRole("button", { name: /Duplicate Pro plan charge/ }).click();
  await expect(page.getByRole("heading", { name: "Duplicate Pro plan charge" })).toBeVisible();
});

test("SR-093 a name in Unanswered opens the profile without jumping the feed", async ({ page }) => {
  await openDashboard(page);
  await page.getByRole("button", { name: /general$/ }).click();
  await expect(page.locator("main").getByText("general", { exact: true })).toBeVisible();
  await panel(page).getByRole("button", { name: /^Unanswered/ }).click();
  // newton's ticket #1 is under "Answered, but the answer looks wrong".
  await panel(page).getByRole("button", { name: "newton-a-newcomer", exact: true }).first().click();
  const profile = page.getByRole("complementary", { name: "Profile: newton-a-newcomer" });
  await expect(profile).toBeVisible();
  await expect(page.getByRole("heading", { name: "Connecting app to Postgres" })).toHaveCount(0);
  await profile.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.locator("main").getByText("general", { exact: true })).toBeVisible();
});

test("SR-093 the member named in an Audit entry opens their profile", async ({ page }) => {
  const [row] = await sql<{ id: number }>("insert into mod_actions (type, target_author_id, status, result, completed_at) values ('timeout', 'demo-scallywag', 'done', 'timed out', now()) returning id");
  await sql("insert into events (type, ref_id) values ('mod_action.changed', $1)", [String(row!.id)]);
  await openDashboard(page);
  await panel(page).getByRole("button", { name: "Audit" }).click();
  await panel(page).getByRole("button", { name: "scallywag-a-scammer", exact: true }).click();
  await expect(page.getByRole("complementary", { name: "Profile: scallywag-a-scammer" })).toBeVisible();
});
