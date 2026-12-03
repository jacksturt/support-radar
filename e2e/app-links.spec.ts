// SR-101: every Discord and Linear link on the dashboard opens the app
// (discord://-/…, linear://…) with an "in browser" link to the website next to
// it, phones get the https link (which the installed app picks up), and
// "Open ticket thread in Discord" opens the thread in the app once the bot has
// made it. Whether the app really comes to the front is SR-102 (live).
import { devices, type Page } from "@playwright/test";
import { E2E_DB, sql } from "./db.js";
import { expect, openDashboard, panel, test, unlockAdmin } from "./helpers.js";

process.env.DATABASE_URL = E2E_DB; // for the bot's runModAction, imported below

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

/** The "in browser" link next to a main link: its accessible name is "<main link text> in browser". */
const fallbackOf = (page: Page, mainText: string) => page.getByRole("link", { name: `${mainText} in browser`, exact: true });

test("SR-101 Discord and Linear links open the apps, with an in-browser fallback; phones get https; the thread button opens the app", async ({ page, browser }) => {
  test.setTimeout(60_000);
  await openDashboard(page);
  await seedLinks();

  // Ticket drawer: the thread badge and the Linear issue.
  let drawer = await openTicket(page, "Production 502s after deploy");
  await expect(drawer.getByRole("link", { name: /Thread open in Discord ↗/ })).toHaveAttribute("href", app("e2e-thread-3"));
  await expect(fallbackOf(page, "✓ Thread open in Discord")).toHaveText("in browser");
  await expect(fallbackOf(page, "✓ Thread open in Discord")).toHaveAttribute("href", web("e2e-thread-3"));
  await expect(drawer.getByRole("link", { name: /RAI-42 in Linear ↗/ })).toHaveAttribute("href", LINEAR_APP);
  await expect(fallbackOf(page, "◆ RAI-42 in Linear")).toHaveText("in browser");
  await expect(fallbackOf(page, "◆ RAI-42 in Linear")).toHaveAttribute("href", LINEAR_WEB);
  await expect(fallbackOf(page, "◆ RAI-42 in Linear")).toHaveAttribute("target", "_blank");
  await drawer.getByRole("button", { name: "Close", exact: true }).click();

  // A 🛠 ticket with the bot's self-serve offer: the conversation, an earlier answer, the bot's reply.
  drawer = await openTicket(page, "502 errors after deploy");
  await expect(drawer.getByRole("link", { name: "Open the conversation ↗" })).toHaveAttribute("href", app("e2e-thread-4"));
  await expect(fallbackOf(page, "Open the conversation")).toHaveAttribute("href", web("e2e-thread-4"));
  await expect(drawer.getByRole("link", { name: /Answered before \(#1\).*↗/ })).toHaveAttribute("href", app("demo-help/e2e-answer"));
  await expect(fallbackOf(page, "💬 Answered before (#1): Connecting to Postgres")).toHaveAttribute("href", web("demo-help/e2e-answer"));
  await expect(drawer.getByRole("link", { name: /See the bot's reply in Discord ↗/ })).toHaveAttribute("href", app("demo-help/e2e-bot-reply"));
  await expect(fallbackOf(page, "See the bot's reply in Discord")).toHaveAttribute("href", web("demo-help/e2e-bot-reply"));
  // Railway docs aren't an app link: still the website.
  await expect(drawer.getByRole("link", { name: /Healthchecks/ })).toHaveAttribute("href", "https://docs.railway.com/guides/healthchecks");
  // No raw website link is the main link anywhere in the drawer: every discord.com / linear.app href is an "in browser".
  for (const a of await drawer.locator('a[href^="https://discord.com"], a[href^="https://linear.app"]').all()) await expect(a).toHaveText("in browser");
  await expect(drawer.getByRole("link", { name: /in browser$/ })).toHaveCount(5); // the badge, the Thread section, the conversation, the answer, the reply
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
  await expect(drawer.getByRole("link", { name: /Thread open in Discord ↗/ })).toHaveAttribute("href", app("e2e-thread-5"));
  await expect(fallbackOf(page, "✓ Thread open in Discord")).toHaveAttribute("href", web("e2e-thread-5"));
  // The dashboard is still here afterwards (a computer doesn't leave the page for discord://).
  await expect(page.getByTitle("Live: streaming from Discord")).toBeVisible();
  await expect.poll(() => navigations).toContain(`requested ${app("e2e-thread-5")}`);

  // On a phone the same links are https (the installed app picks them up), with no "in browser".
  const phone = await browser.newContext({ ...devices["iPhone 13"], baseURL: test.info().project.use.baseURL });
  try {
    const mobile = await phone.newPage();
    await openDashboard(mobile, "/#triage");
    await panel(mobile).getByText("Production 502s after deploy").click();
    const phoneDrawer = mobile.locator("aside").filter({ has: mobile.getByRole("heading", { name: "Production 502s after deploy" }) });
    await expect(phoneDrawer.getByRole("link", { name: /Thread open in Discord ↗/ })).toHaveAttribute("href", web("e2e-thread-3"));
    await expect(phoneDrawer.getByRole("link", { name: /RAI-42 in Linear ↗/ })).toHaveAttribute("href", LINEAR_WEB);
    await expect(phoneDrawer.getByRole("link", { name: /in browser/ })).toHaveCount(0);
  } finally {
    await phone.close();
  }
});

test("SR-101 clicking an existing thread's link also asks the bot to add the moderator; it adds them only if they aren't in it, and only then is there an Audit row", async ({ page }) => {
  test.setTimeout(60_000);
  const { runModAction } = await import("../apps/bot/src/mod-actions.js");
  await page.context().route("https://discord.com/**", (r) => r.abort()); // the "in browser" tab goes nowhere
  await openDashboard(page);
  await seedLinks();
  await unlockAdmin(page);
  await page.getByRole("button", { name: "Close", exact: true }).click();

  // The bot's side, for a moderator signed in with Discord, with a stand-in Discord thread.
  const MOD = "200000000000000002";
  const added: string[] = [];
  const members = new Map<string, unknown>();
  const thread = {
    id: "e2e-thread-3",
    archived: false,
    isThread: () => true,
    members: {
      cache: members,
      fetch: async ({ member }: { member: string }) => {
        if (!members.has(member)) throw new Error("Unknown Member");
        return members.get(member);
      },
      add: async (id: string) => void added.push(id),
    },
  };
  const client = { channels: { fetch: async () => thread } } as never;
  const queueJoin = async () =>
    (await sql<{ id: number }>("insert into mod_actions (type, ticket_id, requested_by, requested_by_name) values ('join_thread', 3, $1, 'Mo Moderator') returning id", [MOD]))[0]!.id;

  // Not in the thread yet: added, and Audit shows it live.
  await panel(page).getByRole("button", { name: "Audit" }).click();
  const first = await queueJoin();
  await expect(page.getByText("Join thread for ticket #3")).toHaveCount(0); // hidden while pending
  await runModAction(client, first);
  expect(added).toEqual([MOD]);
  await expect(panel(page).getByText("Join thread for ticket #3")).toBeVisible();
  await expect(panel(page).getByText("added Mo Moderator to the thread", { exact: false })).toBeVisible();

  // Already in it: nothing happens in Discord and the request leaves no row.
  members.set(MOD, {});
  const second = await queueJoin();
  await runModAction(client, second);
  expect(added).toHaveLength(1);
  expect(await sql("select id from mod_actions where id = $1", [second])).toHaveLength(0);
  await page.reload();
  await expect(page.getByTitle("Live: streaming from Discord")).toBeVisible();
  await panel(page).getByRole("button", { name: "Audit" }).click();
  await expect(panel(page).getByText("Join thread for ticket #3")).toHaveCount(1);
  await panel(page).getByRole("button", { name: /^Tickets/ }).click();

  // The dashboard side: "in browser" opens discord.com in a new tab and sends the join request in the background.
  const drawer = await openTicket(page, "Production 502s after deploy");
  const isJoin = (r: { method(): string; url(): string }) => r.method() === "POST" && r.url().endsWith("/api/tickets/3/open-thread");
  const join = page.waitForRequest(isJoin);
  const popup = page.waitForEvent("popup");
  await fallbackOf(page, "✓ Thread open in Discord").click();
  const response = await (await join).response();
  await (await popup).close();
  expect(response!.status()).toBe(202);
  // The admin token has no Discord account to add, so the API queues nothing.
  expect(await response!.json()).toMatchObject({ joined: false });
  // The badge itself sends it too. (Last: Chrome may hold the tab on an "Open Discord?" prompt.)
  const joinAgain = page.waitForRequest(isJoin);
  await drawer.getByRole("link", { name: /Thread open in Discord ↗/ }).click({ noWaitAfter: true });
  await joinAgain;
  expect(await sql("select id from mod_actions where type = 'join_thread' and requested_by <> $1", [MOD])).toHaveLength(0);
});
