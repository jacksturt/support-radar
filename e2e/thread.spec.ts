// SR-095: a ticket's Discord thread shows in the ticket drawer's "Thread"
// section for signed-in moderators only, and nowhere else. Discord can't be
// driven from a test, so the bot's real backfillThread / ingestMessage /
// ticketThreadParent run against the e2e database with stand-in Discord
// objects (the Discord side itself is SR-096), and the API and browser pick
// the rows up as they would from the deployed bot.
import { MessageReferenceType, type Channel, type Message } from "discord.js";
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

test("SR-098 a Discord reply from anyone but the asker, in the ticket's thread or to its message in the channel, answers it: the card says so and it leaves Unanswered, live and on boot", async ({ page }) => {
  const { ingestMessage } = await import("../apps/bot/src/ingest.js");
  const { markReplies } = await import("../apps/bot/src/answers.js");
  const { db } = await import("@radar/shared");
  const [{ author_id: asker }] = await sql<{ author_id: string }>("select author_id from tickets where id = 2");
  const ASKER = { id: asker!, username: "fiona-a-feature-fan", name: "fiona-a-feature-fan" };
  const T2 = "e2e-thread-2";

  // #2 (medium) gets a thread; #4 (high) has one whose reply was stored before this rule existed.
  await sql("update tickets set discord_thread_id = $1, status = 'open', updated_at = now() where id = 2", [T2]);
  await sql("update tickets set discord_thread_id = 'e2e-thread-4', status = 'open', updated_at = now() where id = 4");
  // A person (the seed's personas are simulator bots, which never count).
  await sql("insert into authors (id, username, display_name) values ('e2e-mia', 'mia-mod', 'Mia from Railway')");
  await sql(
    `insert into messages (discord_id, channel_id, parent_channel_id, author_id, content, created_at, analysis_status)
     values ('e2e-old-thread-reply', 'e2e-thread-4', 'demo-deployments', 'e2e-mia', 'try redeploying from the last green build', now() - interval '1 hour', 'skipped')`,
  );
  await sql("insert into events (type, ref_id) values ('ticket.changed', '2'), ('ticket.changed', '4')");

  await openDashboard(page);
  const p = panel(page);
  const rows = p.getByRole("button").filter({ hasText: /#\d+/ });
  await p.getByRole("button", { name: "Unanswered", exact: true }).click();
  await expect(rows).toHaveCount(4);

  // The bot's own post and the asker's message aren't answers.
  const opts = { selfId: SELF, parentChannelId: "demo-billing" };
  expect(await ingestMessage({ ...discordMessage(BOT, "🎫 Ticket #2 picked up", 3), channelId: T2 } as never, opts)).toBe(true);
  expect(await ingestMessage({ ...discordMessage(ASKER, "thanks, I was charged twice on the 1st", 2), channelId: T2 } as never, opts)).toBe(true);
  const state = async (id: number) => (await sql<{ answer_state: string }>("select answer_state from tickets where id = $1", [id]))[0]!.answer_state;
  expect(await state(2)).toBe("unanswered");
  await expect(rows.filter({ hasText: "Duplicate Pro plan charge" })).toContainText("no reply");

  // Staff replies in the thread: the card flips live and leaves Unanswered.
  expect(await ingestMessage({ ...discordMessage(STAFF, "refunding the duplicate now", 1), channelId: T2 } as never, opts)).toBe(true);
  await expect(rows).toHaveCount(3);
  await expect(p.getByText("Duplicate Pro plan charge")).toHaveCount(0);
  // Only that ticket: #4's thread reply isn't looked at until the sweep.
  expect(await sql("select id, answer_state from tickets where id in (2, 4) order by id")).toEqual([
    { id: 2, answer_state: "replied" },
    { id: 4, answer_state: "unanswered" },
  ]);

  // Boot: the sweep fixes #4 from the reply already stored.
  expect(await db.transaction((tx) => markReplies(tx))).toEqual([4]);
  await expect(rows).toHaveCount(2);
  await expect(p.getByText("502 errors after deploy")).toHaveCount(0);

  // In the channel: a Discord reply to the ticket's message counts, whatever the analyzer makes of it.
  const firstMessage = async (ticketId: number) =>
    (await sql<{ discord_id: string }>("select m.discord_id from tickets t join messages m on m.id = t.message_ids[1] where t.id = $1", [ticketId]))[0]!.discord_id;
  const channelReply = (author: typeof STAFF, replyTo: string, content: string) =>
    ({ ...discordMessage(author, content, 0), channelId: "demo-deployments", reference: { messageId: replyTo } }) as never;
  const chOpts = { selfId: SELF };
  // A reply to a message that isn't part of any ticket does nothing.
  const [{ discord_id: notTicket }] = await sql<{ discord_id: string }>("select discord_id from messages where author_id = 'demo-sparticus' limit 1");
  expect(await ingestMessage(channelReply(STAFF, notTicket!, "please don't post that here"), chOpts)).toBe(true);
  // Neither does the asker replying to their own question (#5 is fiona's).
  const q5 = await firstMessage(5);
  expect(await ingestMessage(channelReply(ASKER, q5, "still failing, any update?"), chOpts)).toBe(true);
  // Nor does a forward of the question: Discord sets a reference on forwards too, but it isn't a reply.
  const forward = { ...discordMessage(STAFF, "", 0), channelId: "demo-general", reference: { messageId: q5, type: MessageReferenceType.Forward } } as never;
  expect(await ingestMessage(forward, chOpts)).toBe(true);
  expect(await state(5)).toBe("unanswered");
  expect((await sql<{ n: number }>("select count(*)::int as n from messages where reply_to_discord_id = $1", [q5]))[0]!.n).toBe(1); // only the asker's own reply
  await expect(rows).toHaveCount(2);
  // Staff replies to #5's question: it leaves Unanswered live.
  expect(await ingestMessage(channelReply(STAFF, q5, "checking us-west now"), chOpts)).toBe(true);
  await expect(rows).toHaveCount(1);
  await expect(p.getByText("Healthchecks failing in us-west")).toHaveCount(0);

  // Boot: a channel reply stored before this rule, to a question since deleted, still counts.
  const q3 = await firstMessage(3);
  await sql("update messages set deleted_at = now() where discord_id = $1", [q3]);
  await sql(
    `insert into messages (discord_id, channel_id, author_id, content, reply_to_discord_id, created_at, analysis_status)
     values ('e2e-old-channel-reply', 'demo-deployments', 'e2e-mia', 'rolling back the edge proxy now', $1, now() - interval '30 minutes', 'skipped')`,
    [q3],
  );
  const [before] = await sql<{ updated_at: string }>("select updated_at::text from tickets where id = 3");
  expect(await db.transaction((tx) => markReplies(tx))).toEqual([3]);
  // The sweep leaves updated_at alone, so an old ticket doesn't look fresh (loose answer linking, merge window, order).
  expect((await sql<{ updated_at: string }>("select updated_at::text from tickets where id = 3"))[0]).toEqual(before);
  await expect(p.getByText("Every active ticket has a reply.")).toBeVisible();

  // Under Active they all show "💬 replied".
  await p.getByRole("button", { name: "Active", exact: true }).click();
  for (const title of ["Duplicate Pro plan charge", "502 errors after deploy", "Healthchecks failing in us-west", "Production 502s after deploy"])
    await expect(rows.filter({ hasText: title })).toContainText("💬 replied");
  // Running the sweep again changes nothing.
  expect(await db.transaction((tx) => markReplies(tx))).toEqual([]);

  // A checked verdict still wins: an answer checked later overrides "replied", and a reply never overrides a verdict.
  await sql("update tickets set answer_state = 'wrong_answer', updated_at = now() where id = 5");
  await sql("insert into events (type, ref_id) values ('ticket.changed', '5')");
  expect(await ingestMessage(channelReply(STAFF, q5, "one more thing"), chOpts)).toBe(true);
  await expect(rows.filter({ hasText: "Healthchecks failing in us-west" })).toContainText("possibly wrong answer");
});
