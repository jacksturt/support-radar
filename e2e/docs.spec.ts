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

test("SR-103 the hand-written journey is the first doc, and its /docs links land on real headings", async ({ page }) => {
  await page.goto("/docs");
  const first = page.locator('a[href^="/docs/"]').first();
  await expect(first).toHaveAttribute("href", "/docs/journey");
  await expect(first).toContainText("Building my interpretation of a Discord support ecosystem");
  await first.click();
  await expect(page.locator("article")).toContainText("Okay I am writing this off the cuff");

  const targets = await page
    .locator('article a[href^="/docs"]')
    .evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute("href")!))]);
  expect(targets.length).toBeGreaterThan(20);
  for (const href of targets) {
    const [path, hash] = href.split("#");
    await page.goto(path);
    if (path === "/docs") {
      await expect(page.getByRole("heading", { name: "Engineering docs" })).toBeVisible();
      continue;
    }
    await expect(page.locator("article h1"), href).toBeVisible();
    if (hash) await expect(page.locator(`[id="${hash}"]`), href).toHaveCount(1);
  }
});
