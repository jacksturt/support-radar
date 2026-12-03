// SR-095: a ticket's Discord thread shows in the ticket drawer's "Thread"
// section for signed-in moderators only, and nowhere else. Discord can't be
// driven from a test, so the bot's real backfillThread / ingestMessage /
// ticketThreadParent run against the e2e database with stand-in Discord
// objects (the Discord side itself is SR-096), and the API and browser pick
// the rows up as they would from the deployed bot.
import type { Channel, Message } from "discord.js";
import { API_URL } from "./constants.js";
import { sql, E2E_DB } from "./db.js";
import { ADMIN_TOKEN, expect, openDashboard, panel, test, unlockAdmin } from "./helpers.js";

process.env.DATABASE_URL = E2E_DB;

const THREAD = "e2e-thread-3"; // ticket #3's Discord thread
const PARENT = "demo-deployments"; // ticket #3 ("Production 502s after deploy") came from #deployments
const SELF = "e2e-bot-self"; // the bot's own user id
const APP_LINK = `discord://-/channels/100000000000000001/${THREAD}`;
const WEB_LINK = `https://discord.com/channels/100000000000000001/${THREAD}`;

let seq = 0;
/** Just enough of a discord.js Message for ingestMessage. */
function discordMessage(author: { id: string; username: string; name: string; bot?: boolean }, content: string, minutesAgo: number): Message {
  const createdAt = new Date(Date.now() - minutesAgo * 60_000);
  return {
    id: `e2e-thread-msg-${++seq}-${Date.now()}`,
    channelId: THREAD,
    system: false,
    content,
    author: { id: author.id, username: author.username, globalName: author.name, bot: Boolean(author.bot), displayAvatarURL: () => null },
    member: null,
    createdAt,
    createdTimestamp: createdAt.getTime(),
    editedAt: null,
    reference: null,
    attachments: new Map(),
    stickers: new Map(),
    mentions: { users: new Map() },
  } as unknown as Message;
}

const BOT = { id: SELF, username: "sturts-station", name: "Sturt's Station", bot: true };
const FRED = { id: "demo-fred", username: "founder-fred", name: "Founder Fred" };
const STAFF = { id: "e2e-staff", username: "sam-staff", name: "Sam from Railway" };

/** Everything the public stream replays from the start of the outbox, read for a moment. */
async function publicStreamText(): Promise<string> {
  const ctrl = new AbortController();
  const res = await fetch(`${API_URL}/api/stream?since=0`, { signal: ctrl.signal });
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let text = "";
  const stop = setTimeout(() => ctrl.abort(), 2_000);
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    // aborted: that's the end of the sample
  } finally {
    clearTimeout(stop);
  }
  return text;
}

test("SR-095 a ticket's Discord thread shows in the drawer for moderators only, refreshes, opens in the Discord app, stays out of the feed and isn't analyzed", async ({ page, request }) => {
  test.setTimeout(60_000);
  const { backfillThread, ticketThreadParent } = await import("../apps/bot/src/threads.js");
  const { ingestMessage } = await import("../apps/bot/src/ingest.js");

  // Ticket #3 gets a thread, as "Open ticket thread in Discord" does.
  await sql("update tickets set discord_thread_id = $1, status = 'open', updated_at = now() where id = 3", [THREAD]);
  await sql("insert into events (type, ref_id) values ('ticket.changed', '3')");

  // Only ticket threads under a watched channel are ingested.
  const watchedParent = () => true;
  const thread = (id: string) => ({ id, parentId: PARENT, parent: {}, isThread: () => true }) as unknown as Channel;
  expect(await ticketThreadParent(thread(THREAD), watchedParent)).toBe(PARENT);
  expect(await ticketThreadParent(thread("e2e-some-other-thread"), watchedParent)).toBeNull();
  expect(await ticketThreadParent(thread(THREAD), () => false)).toBeNull();
  expect(await ticketThreadParent({ id: PARENT, isThread: () => false } as unknown as Channel, watchedParent)).toBeNull();

  // Backfill: what was said before the bot saw the thread. Discord returns newest first.
  const history = [
    discordMessage(FRED, "still 502ing after the rollback, here are my deploy logs", 4),
    discordMessage(BOT, "🎫 Ticket #3: Production 502s after deploy. A moderator will help you here.", 5),
  ];
  const fakeThread = { id: THREAD, parentId: PARENT, messages: { fetch: async () => new Map(history.map((m) => [m.id, m])) } };
  expect(await backfillThread(fakeThread as never, SELF)).toBe(2);
  expect(await backfillThread(fakeThread as never, SELF)).toBe(0); // idempotent, like the channel backfill

  // The API: thread messages for moderators only; channels stay public.
  const url = `${API_URL}/api/messages?channel=${THREAD}&limit=100`;
  expect((await request.get(url)).status()).toBe(401);
  expect((await request.get(url, { headers: { Authorization: "Bearer wrong" } })).status()).toBe(401);
  const asMod = await request.get(url, { headers: { Authorization: `Bearer ${ADMIN_TOKEN}` } });
  expect(asMod.status()).toBe(200);
  expect(await asMod.json()).toHaveLength(2);
  expect((await request.get(`${API_URL}/api/messages?channel=${PARENT}`)).status()).toBe(200);

  // The public stream never carries thread rows (a replay from the start sends every other message).
  const streamed = await publicStreamText();
  expect(streamed).toContain("rolled back and");
  expect(streamed).not.toContain("still 502ing after the rollback");
  expect(streamed).not.toContain("A moderator will help you here.");

  // Signed out: no thread content, just the prompt and the Discord links.
  await openDashboard(page);
  await panel(page).getByRole("button").filter({ hasText: "Production 502s after deploy" }).click();
  const drawer = page.locator("aside").filter({ has: page.getByRole("heading", { name: "Production 502s after deploy" }) });
  const section = drawer.getByRole("region", { name: "Thread" });
  await expect(section.getByText("Sign in to read the thread", { exact: false })).toBeVisible();
  await expect(section.getByRole("listitem")).toHaveCount(0);
  await expect(page.getByText("still 502ing after the rollback")).toHaveCount(0);
  await expect(section.getByRole("link", { name: /Open in Discord ↗/ })).toHaveAttribute("href", APP_LINK);
  await expect(section.getByRole("button", { name: "Refresh" })).toHaveCount(0);
  await drawer.getByRole("button", { name: "Close", exact: true }).click();

  // Signed in: the history loads, oldest first.
  await unlockAdmin(page);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await panel(page).getByRole("button").filter({ hasText: "Production 502s after deploy" }).click();
  await expect(section.getByRole("listitem")).toHaveCount(2);
  await expect(section.getByRole("listitem").nth(0)).toContainText("A moderator will help you here.");
  await expect(section.getByRole("listitem").nth(1)).toContainText("still 502ing after the rollback");

  // Discord links open the Discord app (discord://), with the website as a fallback.
  await expect(section.getByRole("link", { name: /Open in Discord ↗/ })).toHaveAttribute("href", APP_LINK);
  await expect(section.getByRole("link", { name: "Open in Discord in browser", exact: true })).toHaveAttribute("href", WEB_LINK);
  await expect(drawer.getByRole("link", { name: /Thread open in Discord ↗/ })).toHaveAttribute("href", APP_LINK);

  // A new message shows on Refresh...
  expect(await ingestMessage(discordMessage(STAFF, "looking into it now, can you share the deployment id?", 1), { selfId: SELF, parentChannelId: PARENT })).toBe(true);
  await section.getByRole("button", { name: "Refresh" }).click();
  await expect(section.getByRole("listitem")).toHaveCount(3);
  await expect(section.getByRole("listitem").nth(2)).toContainText("can you share the deployment id?");
  // ...and by itself within the 10 s poll.
  expect(await ingestMessage(discordMessage(FRED, "deployment id is 7f3c, thanks", 0), { selfId: SELF, parentChannelId: PARENT })).toBe(true);
  await expect(section.getByRole("listitem").nth(3)).toContainText("deployment id is 7f3c", { timeout: 15_000 });

  // Names open the profile over the drawer.
  await section.getByRole("button", { name: "Sam from Railway", exact: true }).click();
  const profile = page.getByRole("complementary", { name: "Profile: Sam from Railway" });
  await expect(profile).toBeVisible();
  await profile.getByRole("button", { name: "Close", exact: true }).click();
  await expect(drawer).toBeVisible();

  // Stored only: never queued for analysis, no labels.
  const rows = await sql<{ analysis_status: string; parent_channel_id: string; analyzed: boolean }>(
    "select analysis_status, parent_channel_id, exists (select 1 from analyses a where a.message_id = m.id) as analyzed from messages m where channel_id = $1",
    [THREAD],
  );
  expect(rows).toHaveLength(4);
  for (const r of rows) expect(r).toEqual({ analysis_status: "skipped", parent_channel_id: PARENT, analyzed: false });

  // Not in the feed: the parent channel shows its own messages, not the thread's.
  await drawer.getByRole("button", { name: "Close", exact: true }).click();
  await page.locator("nav:visible").first().getByRole("button", { name: /deployments$/ }).click();
  const feed = page.locator("main");
  await expect(feed.getByText(/^rolled back and it's STILL 502ing/)).toBeVisible();
  await expect(page.getByText("can you share the deployment id?")).toHaveCount(0);
  await expect(page.getByText("still 502ing after the rollback")).toHaveCount(0);
});

test("SR-095 a ticket thread with no messages yet says so", async ({ page }) => {
  await sql("update tickets set discord_thread_id = 'e2e-empty-thread', status = 'open', updated_at = now() where id = 4");
  await sql("insert into events (type, ref_id) values ('ticket.changed', '4')");
  await openDashboard(page);
  await unlockAdmin(page);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await panel(page).getByRole("button").filter({ hasText: "502 errors after deploy" }).click();
  const drawer = page.locator("aside").filter({ has: page.getByRole("heading", { name: "502 errors after deploy" }) });
  await expect(drawer.getByRole("region", { name: "Thread" }).getByText("No messages in the thread yet.", { exact: false })).toBeVisible();
  // A ticket without a thread has no Thread section.
  await drawer.getByRole("button", { name: "Close", exact: true }).click();
  await panel(page).getByRole("button").filter({ hasText: "Duplicate Pro plan charge" }).click();
  const other = page.locator("aside").filter({ has: page.getByRole("heading", { name: "Duplicate Pro plan charge" }) });
  await expect(other).toBeVisible();
  await expect(other.getByRole("region", { name: "Thread" })).toHaveCount(0);
});
