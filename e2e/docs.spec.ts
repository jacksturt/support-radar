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

test("SR-097 the changelog: one entry per PR, the days before PRs by day, and every heading its own anchor", async ({ page }) => {
  const dupKeys: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" && m.text().includes("same key")) dupKeys.push(m.text());
  });
  await page.goto("/docs/changelog");
  const article = page.locator("article");
  await expect(article.locator("h1")).toBeVisible();

  // Two kinds of entry: "PR #N: ..." for each merged pull request, "#000N: ..." for each day before PRs.
  const entries = await article.locator("h2").allTextContents();
  const prEntries = entries.filter((t) => /^PR #\d+: /.test(t));
  const dayEntries = entries.filter((t) => /^#\d{4}: /.test(t));
  expect(prEntries.length + dayEntries.length, "every entry is one of the two kinds").toBe(entries.length);

  // PR entries: newest PR first, all above the daily history, each linking its own PR.
  const prNumbers = prEntries.map((t) => Number(t.match(/^PR #(\d+)/)![1]));
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 14, 17, 18, 19, 20]) expect(prNumbers).toContain(n);
  // PRs merged into another PR's branch are told in that PR's entry, not on their own.
  for (const n of [15, 16]) expect(prNumbers).not.toContain(n);
  expect(prNumbers).toEqual([...prNumbers].sort((a, b) => b - a));
  expect(entries.slice(0, prEntries.length)).toEqual(prEntries);
  for (const n of prNumbers) {
    const entry = article.locator("h2", { hasText: `PR #${n}:` });
    const link = entry.locator("xpath=following-sibling::p[1]").getByRole("link", { name: `Pull request #${n}` });
    await expect(link).toHaveAttribute("href", new RegExp(`/pull/${n}$`));
  }

  // The days before PRs are closed history: exactly these five, newest first, each with its date.
  expect(dayEntries.map((t) => t.slice(0, 5))).toEqual(["#0005", "#0004", "#0003", "#0002", "#0001"]);
  const dates = await article
    .locator("h2", { hasText: /^#\d{4}: / })
    .evaluateAll((hs) => hs.map((h) => h.nextElementSibling?.textContent ?? ""));
  expect(dates).toEqual(["2026-12-01", "2026-11-30", "2026-11-28", "2026-11-25", "2026-11-24"]);

  // Every daily entry has "Fixes and improvements": GitHub-style -1, -2 suffixes keep the ids unique.
  const ids = await article.locator("h2[id], h3[id]").evaluateAll((hs) => hs.map((h) => h.id));
  expect(new Set(ids).size, "duplicate heading ids").toBe(ids.length);
  expect(ids).toContain("fixes-and-improvements");
  expect(ids).toContain("fixes-and-improvements-1");

  // The section links (sidebar and "On this page") point at ids the article actually has.
  const targets = await page.locator('a[href^="#"]').evaluateAll((as) => as.map((a) => a.getAttribute("href")!.slice(1)));
  expect(targets.length).toBeGreaterThan(0);
  for (const t of targets) expect(ids, `link #${t} has no heading`).toContain(t);

  // Each "Fixes and improvements" belongs to its own day: the plain id to the newest day, -1 to the one before.
  const entryOf = (id: string) =>
    page.locator(`#${id}`).evaluate((h) => {
      let el: Element | null = h;
      while (el && el.tagName !== "H2") el = el.previousElementSibling;
      return el?.textContent ?? "";
    });
  expect(await entryOf("fixes-and-improvements")).toBe(dayEntries[0]);
  expect(await entryOf("fixes-and-improvements-1")).toBe(dayEntries[1]);
  expect(dupKeys).toEqual([]);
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
