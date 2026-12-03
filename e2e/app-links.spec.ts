// SR-101: every Discord and Linear link on the dashboard opens the app
// (discord://-/…, linear://…) with an "in browser" link to the website next to
// it, phones get the https link (which the installed app picks up), and
// "Open ticket thread in Discord" opens the thread in the app once the bot has
// made it. Whether the app really comes to the front is SR-102 (live).
import { devices, type Page } from "@playwright/test";
import { sql } from "./db.js";
import { expect, openDashboard, panel, test, unlockAdmin } from "./helpers.js";

const GUILD = "100000000000000001"; // GUILD_ID in playwright.config.ts
const web = (path: string) => `https://discord.com/channels/${GUILD}/${path}`;
const app = (path: string) => `discord://-/channels/${GUILD}/${path}`;
const LINEAR_WEB = "https://linear.app/example/issue/RAI-42/production-502s";
const LINEAR_APP = "linear://example/issue/RAI-42/production-502s";

const emit = (id: number) => sql("insert into events (type, ref_id) values ('ticket.changed', $1)", [String(id)]);

/** #3 gets a thread and a Linear issue; #4 becomes a 🛠 ticket with a thread and the bot's self-serve offer. */
async function seedLinks() {
  await sql(
    `update tickets set discord_thread_id = 'e2e-thread-3', status = 'open', linear_issue_id = 'issue-e2e', linear_identifier = 'RAI-42',
       linear_url = $1, linear_state_type = 'unstarted', updated_at = now() where id = 3`,
    [LINEAR_WEB],
  );
  const help = {
    docs: [{ title: "Healthchecks", url: "https://docs.railway.com/guides/healthchecks" }],
    answers: [{ ticketId: 1, title: "Connecting to Postgres", url: web("demo-help/e2e-answer") }],
    messageUrl: web("demo-help/e2e-bot-reply"),
  };
  await sql(
    `update tickets set discord_thread_id = 'e2e-thread-4', engineer_requested_at = now(), engineer_details = 'deploys 502',
       self_serve = 'offered', help_offered = $1::jsonb, updated_at = now() where id = 4`,
    [JSON.stringify(help)],
  );
  await emit(3);
  await emit(4);
}

async function openTicket(page: Page, title: string) {
  await panel(page).getByRole("button").filter({ hasText: title }).first().click();
  return page.locator("aside").filter({ has: page.getByRole("heading", { name: title }) });
}

/** The "in browser" link right after a main link (they're siblings). */
const fallbackOf = (page: Page, mainName: string | RegExp) =>
  page.getByRole("link", { name: mainName }).locator("xpath=following-sibling::a[1]");

test("SR-101 Discord and Linear links open the apps, with an in-browser fallback; phones get https; the thread button opens the app", async ({ page, browser }) => {
  test.setTimeout(60_000);
  await openDashboard(page);
  await seedLinks();

  // Ticket drawer: the thread badge and the Linear issue.
  let drawer = await openTicket(page, "Production 502s after deploy");
  await expect(drawer.getByRole("link", { name: /Thread open in Discord/ })).toHaveAttribute("href", app("e2e-thread-3"));
  await expect(fallbackOf(page, /Thread open in Discord/)).toHaveText("in browser");
  await expect(fallbackOf(page, /Thread open in Discord/)).toHaveAttribute("href", web("e2e-thread-3"));
  await expect(drawer.getByRole("link", { name: /RAI-42 in Linear/ })).toHaveAttribute("href", LINEAR_APP);
  await expect(fallbackOf(page, /RAI-42 in Linear/)).toHaveText("in browser");
  await expect(fallbackOf(page, /RAI-42 in Linear/)).toHaveAttribute("href", LINEAR_WEB);
  await expect(fallbackOf(page, /RAI-42 in Linear/)).toHaveAttribute("target", "_blank");
  await drawer.getByRole("button", { name: "Close", exact: true }).click();

  // A 🛠 ticket with the bot's self-serve offer: the conversation, an earlier answer, the bot's reply.
  drawer = await openTicket(page, "502 errors after deploy");
  await expect(drawer.getByRole("link", { name: "Open the conversation ↗" })).toHaveAttribute("href", app("e2e-thread-4"));
  await expect(fallbackOf(page, "Open the conversation ↗")).toHaveAttribute("href", web("e2e-thread-4"));
  await expect(drawer.getByRole("link", { name: /Answered before \(#1\)/ })).toHaveAttribute("href", app("demo-help/e2e-answer"));
  await expect(fallbackOf(page, /Answered before \(#1\)/)).toHaveAttribute("href", web("demo-help/e2e-answer"));
  await expect(drawer.getByRole("link", { name: /See the bot's reply in Discord/ })).toHaveAttribute("href", app("demo-help/e2e-bot-reply"));
  await expect(fallbackOf(page, /See the bot's reply in Discord/)).toHaveAttribute("href", web("demo-help/e2e-bot-reply"));
  // Railway docs aren't an app link: still the website.
  await expect(drawer.getByRole("link", { name: /Healthchecks/ })).toHaveAttribute("href", "https://docs.railway.com/guides/healthchecks");
  // No raw website link is the main link anywhere in the drawer: every discord.com / linear.app href is an "in browser".
  for (const a of await drawer.locator('a[href^="https://discord.com"], a[href^="https://linear.app"]').all()) await expect(a).toHaveText("in browser");
  await drawer.getByRole("button", { name: "Close", exact: true }).click();

  // "Open ticket thread in Discord": the API queues it, the bot makes the thread (simulated here),
  // and the drawer then opens the thread in the Discord app by itself. The browser hands
  // discord:// to the OS (nothing here in a test), so the request is read off DevTools.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Page.enable");
  const navigations: string[] = [];
  cdp.on("Page.frameRequestedNavigation", (e) => navigations.push(`requested ${e.url}`));
  await unlockAdmin(page);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  drawer = await openTicket(page, "Healthchecks failing in us-west");
  expect(navigations).toHaveLength(0); // opening drawers never opens the app by itself
  await drawer.getByRole("button", { name: "Open ticket thread in Discord" }).click();
  await expect(drawer.getByRole("button", { name: "Opening thread…" })).toBeVisible();
  await sql("update tickets set discord_thread_id = 'e2e-thread-5', status = 'open', updated_at = now() where id = 5");
  await emit(5);
  await expect(drawer.getByRole("link", { name: /Thread open in Discord/ })).toHaveAttribute("href", app("e2e-thread-5"));
  await expect(fallbackOf(page, /Thread open in Discord/)).toHaveAttribute("href", web("e2e-thread-5"));
  // The dashboard is still here afterwards (a computer doesn't leave the page for discord://).
  await expect(page.getByTitle("Live: streaming from Discord")).toBeVisible();
  await expect.poll(() => navigations).toContain(`requested ${app("e2e-thread-5")}`);

  // On a phone the same links are https (the installed app picks them up), with no "in browser".
  const phone = await browser.newContext({ ...devices["iPhone 13"], baseURL: test.info().project.use.baseURL });
  const mobile = await phone.newPage();
  await openDashboard(mobile, "/#triage");
  await mobile.getByText("Production 502s after deploy").click();
  const phoneDrawer = mobile.locator("aside").filter({ has: mobile.getByRole("heading", { name: "Production 502s after deploy" }) });
  await expect(phoneDrawer.getByRole("link", { name: /Thread open in Discord/ })).toHaveAttribute("href", web("e2e-thread-3"));
  await expect(phoneDrawer.getByRole("link", { name: /RAI-42 in Linear/ })).toHaveAttribute("href", LINEAR_WEB);
  await expect(phoneDrawer.getByRole("link", { name: "in browser" })).toHaveCount(0);
  await phone.close();
});
