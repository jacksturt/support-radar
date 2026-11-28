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
