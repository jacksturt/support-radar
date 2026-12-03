// The QA checklist (apps/web/src/checklist/checklist-data.ts) and the specs
// in this folder describe the same SR- ids. The first test keeps them honest
// in both directions, so the checklist's hand-maintained `e2e` field can't
// drift from what's actually automated.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CHECKLIST } from "../apps/web/src/checklist/checklist-data";
import { expect, test } from "./helpers.js";

const E2E_DIR = path.dirname(fileURLToPath(import.meta.url));

test("checklist and e2e specs agree on coverage", () => {
  const items = CHECKLIST.flatMap((s) => s.items);
  const ids = items.map((i) => i.id);
  expect(new Set(ids).size, "duplicate checklist ids").toBe(ids.length);

  const specIds = new Map<string, string>();
  for (const f of fs.readdirSync(E2E_DIR).filter((f) => f.endsWith(".spec.ts"))) {
    for (const m of fs.readFileSync(path.join(E2E_DIR, f), "utf8").matchAll(/\btest\(\s*["'`](SR-\d{3})\b/g)) specIds.set(m[1]!, f);
  }
  const byId = new Map(items.map((i) => [i.id, i]));
  for (const [id, file] of specIds) {
    const item = byId.get(id);
    expect(item, `${file} tests ${id}, which isn't in the checklist`).toBeTruthy();
    expect(["covered", "partial"], `${id} has a spec (${file}) but is marked e2e: ${item?.e2e}`).toContain(item?.e2e);
    expect(item?.e2eNote ?? "", `${id}'s e2eNote should name ${file}`).toContain(file);
  }
  for (const item of items) {
    if (item.e2e === "covered" || item.e2e === "partial") expect(specIds.has(item.id), `${item.id} is marked e2e: ${item.e2e} but no spec title starts with it`).toBe(true);
    if (item.phase === "live") expect(item.e2e, `${item.id} is live; e2e is tracked for dashboard items only`).toBeUndefined();
    else expect(item.e2e, `${item.id} is a dashboard item with no e2e status`).toBeDefined();
    expect(item.steps?.length ?? 0, `${item.id} has no steps`).toBeGreaterThan(0);
  }
});

test("SR-064 QA checklist: marks persist, filters work, Clear all resets", async ({ page }) => {
  await page.goto("/dev/checklist");
  await expect(page.getByRole("heading", { name: "QA checklist" })).toBeVisible();
  const row = (id: string) => page.locator(`[data-item="${id}"]`);

  await row("SR-001").getByRole("button", { name: "Mark as passed" }).click();
  await row("SR-002").getByRole("button", { name: "Mark as failed" }).click();
  await row("SR-002").getByRole("button", { name: "Mark as weird behavior" }).click();
  await expect(page.getByText(/^1 \/ \d+ passed/)).toBeVisible();
  await expect(page.getByText("· 1 failed")).toBeVisible();
  await expect(page.getByText("· 1 weird")).toBeVisible();

  await page.reload();
  await expect(row("SR-001").getByRole("button", { name: "Mark as passed" })).toHaveAttribute("aria-pressed", "true");
  await expect(row("SR-002").getByRole("button", { name: "Mark as failed" })).toHaveAttribute("aria-pressed", "true");

  // Steps open from the labelled button or from the item's title, and close again.
  const step = row("SR-004").getByText(/Click a "🎫 ticket #N" link/);
  await expect(row("SR-004").getByRole("button", { name: "Show steps" })).toHaveText(/Steps \(4\)/);
  await row("SR-004").getByRole("button", { name: "Show steps" }).click();
  await expect(step).toBeVisible();
  await expect(row("SR-004").getByRole("button", { name: "Hide steps" })).toHaveAttribute("aria-expanded", "true");
  await row("SR-004").getByRole("button", { name: /^The ticket link opens the ticket/ }).click();
  await expect(step).toBeHidden();
  await page.getByRole("button", { name: "Expand all steps" }).click();
  await expect(step).toBeVisible();
  await expect(row("SR-064").getByText(/Expand all steps/).first()).toBeVisible();
  await page.getByRole("button", { name: "Collapse all steps" }).click();
  await expect(step).toBeHidden();

  // The search also looks inside the steps.
  await page.getByPlaceholder("Filter items…").fill("net-internals");
  await expect(row("SR-031")).toBeVisible();
  await expect(row("SR-001")).toHaveCount(0);
  await page.getByPlaceholder("Filter items…").fill("");

  await page.getByLabel("Phase").selectOption("live");
  await expect(row("SR-001")).toHaveCount(0);
  await expect(row("SR-044")).toBeVisible();
  await page.getByLabel("Phase").selectOption("all");
  await page.getByPlaceholder("Filter items…").fill("linear");
  await expect(row("SR-047")).toBeVisible();
  await expect(row("SR-001")).toHaveCount(0);
  await page.getByPlaceholder("Filter items…").fill("");

  // Result: Untested hides anything marked; Failed shows only failures.
  await page.getByLabel("Result").selectOption("untested");
  await expect(row("SR-001")).toHaveCount(0);
  await expect(row("SR-002")).toHaveCount(0);
  await expect(row("SR-003")).toBeVisible();
  await page.getByLabel("Result").selectOption("failed");
  await expect(row("SR-002")).toBeVisible();
  await expect(row("SR-001")).toHaveCount(0);
  await page.getByLabel("Result").selectOption("all");

  page.once("dialog", (d) => void d.accept());
  // exact: item titles are buttons too, and SR-064's own title contains "Clear all".
  await page.getByRole("button", { name: "Clear all", exact: true }).click();
  await expect(page.getByText(/^0 \/ \d+ passed/)).toBeVisible();
  await expect(row("SR-001").getByRole("button", { name: "Mark as passed" })).toHaveAttribute("aria-pressed", "false");
});
