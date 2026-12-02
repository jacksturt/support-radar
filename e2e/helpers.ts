import { test as base, expect, type Page } from "@playwright/test";
import { reset } from "./db.js";

import { ADMIN_TOKEN } from "./constants.js";
export { ADMIN_TOKEN };

/** Every test starts from the same seeded database. */
export const test = base.extend<{ seeded: void }>({
  seeded: [
    async ({}, use) => {
      await reset();
      await use();
    },
    { auto: true },
  ],
});
export { expect };

/** Load the dashboard and wait until the live stream is connected and the seed is visible. */
export async function openDashboard(page: Page, path = "/"): Promise<void> {
  await page.goto(path);
  await expect(page.getByTitle("Live: streaming from Discord")).toBeVisible();
}

/** Enter the moderator token through the Admin drawer, as a person would. */
export async function unlockAdmin(page: Page, token = ADMIN_TOKEN): Promise<void> {
  await page.getByRole("button", { name: /Admin/ }).click();
  // Discord sign-in is off in e2e, so the token box opens by itself once the panel knows.
  await page.getByPlaceholder("ADMIN_TOKEN").fill(token);
  await page.getByRole("button", { name: "Save" }).click();
}

export const panel = (page: Page) => page.locator("aside").filter({ has: page.getByRole("button", { name: /^Tickets/ }) });
