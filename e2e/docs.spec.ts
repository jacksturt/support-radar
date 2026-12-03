// SR-027: every /docs page renders with all code references resolved.
// The docs' [[path#needle]] references are resolved against the repo when the
// web app builds; a renamed function or moved file shows up here as a failure.
import { expect, test } from "./helpers.js";

test("SR-027 every docs page renders with all code references resolved", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/docs");
  await expect(page.getByRole("heading", { name: "Engineering docs" })).toBeVisible();
  const slugs = await page.locator('a[href^="/docs/"]').evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute("href")!.split("/").pop()!))]);
  expect(slugs.length).toBeGreaterThanOrEqual(10);

  for (const slug of slugs) {
    await page.goto(`/docs/${slug}`);
    const article = page.locator("article");
    await expect(article.locator("h1")).toBeVisible();
    await expect(page.getByRole("alert"), `${slug}: drifted code refs`).toHaveCount(0);
    await expect(article.locator("[data-unresolved]"), `${slug}: unresolved refs`).toHaveCount(0);
    expect(await article.locator("[data-coderef]").count(), `${slug}: no code refs`).toBeGreaterThan(0);
    // Prose only: code spans and blocks may show the [[ ]] syntax on purpose.
    const text = await article.evaluate((el) => {
      const copy = el.cloneNode(true) as HTMLElement;
      copy.querySelectorAll("code, pre").forEach((c) => c.remove());
      return copy.innerText;
    });
    expect(text.match(/\[\[[^\n]{0,80}/g) ?? [], `${slug}: literal [[ refs`).toEqual([]);
    expect(text, `${slug}: sequence diagram error`).not.toContain("sequence diagram error");
  }
  expect(errors).toEqual([]);
});

test("SR-028 the dashboard links to the docs and back", async ({ page }) => {
  await page.goto("/");
  await page.getByTitle("Engineering docs").click();
  await expect(page).toHaveURL(/\/docs$/);
  await page.getByRole("link", { name: "Live streaming" }).click();
  await expect(page.locator("article h1")).toHaveText("Live streaming");
  await page.getByRole("link", { name: "← Dashboard" }).click();
  await expect(page.getByTitle("Live: streaming from Discord")).toBeVisible();
});

test("SR-067 the glossary filters as you type and every row links to code", async ({ page }) => {
  await page.goto("/docs/glossary");
  const rows = page.locator("article tbody tr");
  await expect(rows.first()).toBeVisible();
  const total = await rows.count();
  expect(total).toBeGreaterThan(80);
  expect(await page.locator("article tbody tr:not(:has([data-coderef]))").count(), "rows without a code link").toBe(0);

  await page.keyboard.press("/");
  await expect(page.getByLabel("Filter table")).toBeFocused();
  await page.keyboard.type("replay overlap");
  const visible = page.locator("article tbody tr:visible");
  await expect(visible).toHaveCount(1);
  await expect(visible.first()).toContainText("REPLAY_OVERLAP");
  await expect(page.getByText("1 match")).toBeVisible();

  // Matches file names inside code links too.
  await page.getByLabel("Filter table").fill("linear.ts");
  expect(await visible.count()).toBeGreaterThanOrEqual(6);
  await page.getByLabel("Filter table").fill("");
  await expect(rows.filter({ visible: true })).toHaveCount(total);
});

test("SR-097 repeated headings get unique anchors, and the page links land on them", async ({ page }) => {
  const dupKeys: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" && m.text().includes("same key")) dupKeys.push(m.text());
  });
  await page.goto("/docs/changelog");
  const article = page.locator("article");
  await expect(article.locator("h1")).toBeVisible();

  // Every changelog entry has "Fixes and improvements": GitHub-style -1, -2 suffixes keep the ids unique.
  const ids = await article.locator("h2[id], h3[id]").evaluateAll((hs) => hs.map((h) => h.id));
  expect(ids.length).toBeGreaterThan(10);
  expect(new Set(ids).size, "duplicate heading ids").toBe(ids.length);
  expect(ids).toContain("fixes-and-improvements");
  expect(ids).toContain("fixes-and-improvements-1");

  // The section links (sidebar and "On this page") point at ids the article actually has.
  const targets = await page.locator('a[href^="#"]').evaluateAll((as) => as.map((a) => a.getAttribute("href")!.slice(1)));
  expect(targets.length).toBeGreaterThan(0);
  for (const t of targets) expect(ids, `link #${t} has no heading`).toContain(t);

  // Each "Fixes and improvements" belongs to its own day: the plain id to the newest entry, -1 to the one before.
  const entryOf = (id: string) =>
    page.locator(`#${id}`).evaluate((h) => {
      let el: Element | null = h;
      while (el && el.tagName !== "H2") el = el.previousElementSibling;
      return el?.textContent ?? "";
    });
  const days = await article.locator("h2").allTextContents();
  expect(await entryOf("fixes-and-improvements")).toBe(days[0]);
  expect(await entryOf("fixes-and-improvements-1")).toBe(days[1]);
  expect(dupKeys).toEqual([]);
});
