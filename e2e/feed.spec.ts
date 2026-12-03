// SR-001 – SR-006, SR-031, SR-070, SR-104, SR-105: loading, channels, the live feed,
// reconnect replay, the "new messages" pill and unread dots.
import pg from "pg";
import { API_URL } from "./constants.js";
import { E2E_DB, postMessage, sql } from "./db.js";
import { expect, openDashboard, test } from "./helpers.js";

test("SR-001 dashboard loads and the live stream connects", async ({ page }) => {
  await openDashboard(page);
  await expect(page.getByText("Sturt's Station").first()).toBeVisible();
});

test("SR-002 channels are listed under their categories and #help is selected by default", async ({ page }) => {
  await openDashboard(page);
  const nav = page.locator("nav:visible").first();
  await expect(nav.getByText("🛟 Support")).toBeVisible();
  await expect(nav.getByText("💬 Community")).toBeVisible();
  for (const name of ["help", "deployments", "general"]) await expect(nav.getByRole("button", { name: new RegExp(`${name}$`) })).toBeVisible();
  await expect(page.locator("main").getByText("help", { exact: true })).toBeVisible();
  await expect(page.getByText(/^hi all! how do i connect my node app/)).toBeVisible();
});

test("SR-003 messages show their analysis: intent, bad-actor labels and ticket link", async ({ page }) => {
  await openDashboard(page);
  const feed = page.locator("main");
  await expect(feed.getByText("question", { exact: true }).first()).toBeVisible();
  await expect(feed.getByText(/Scammer/).first()).toBeVisible();
  await expect(feed.getByRole("button", { name: "🎫 ticket #1", exact: true })).toBeVisible();
});

test("SR-004 the ticket link opens the ticket with its summary, source message and checked answers", async ({ page }) => {
  await openDashboard(page);
  await page.getByRole("button", { name: "🎫 ticket #1", exact: true }).click();
  const drawer = page.locator("aside").filter({ has: page.getByRole("heading", { name: "Connecting app to Postgres" }) });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByText("New user unsure how to wire DATABASE_URL")).toBeVisible();
  await expect(drawer.getByText("how do i connect my node app to the postgres")).toBeVisible();
  await expect(drawer.getByText("just paste the public postgres url")).toBeVisible();
  await expect(drawer.getByText("Committing credentials leaks them")).toBeVisible();
  await drawer.getByRole("button", { name: "Close", exact: true }).click();
  await expect(drawer).toBeHidden();
});

test("SR-005 switching channels shows that channel's messages", async ({ page }) => {
  await openDashboard(page);
  await page.locator("nav:visible").first().getByRole("button", { name: /general$/ }).click();
  await expect(page.getByText("$MOONBAG launching NOW").first()).toBeVisible();
  await expect(page.getByText(/^hi all! how do i connect my node app/)).toBeHidden();
});

test("SR-006 a new message streams in live without a reload", async ({ page }) => {
  await openDashboard(page);
  const text = `live e2e message ${Date.now()}`;
  await postMessage({ channel: "demo-help", author: "demo-powder", content: text, intent: "chitchat" });
  await expect(page.getByText(text)).toBeVisible();
});

test("SR-031 the browser keeps retrying after a failed reconnect and catches up once back", async ({ page }) => {
  // A reconnect answered with a non-200 (a 502 from the edge while the API
  // redeploys) makes Chrome close an EventSource for good; the dashboard must
  // retry on its own. First connection: opens, then ends at once (a dropped
  // connection). Every reconnect after that: 502, until the "API" is back.
  let calls = 0;
  await page.route("**/api/stream*", (route) =>
    calls++ === 0
      ? route.fulfill({ status: 200, headers: { "content-type": "text/event-stream" }, body: "retry: 500\n\n" })
      : route.fulfill({ status: 502, body: "Bad Gateway" }),
  );
  await page.goto("/");
  await expect(page.getByText(/^hi all! how do i connect my node app/)).toBeVisible(); // snapshot loaded
  await expect(page.getByTitle("Reconnecting…")).toBeVisible();

  // Something happens while the stream is down, and a retry or two fails.
  const text = `missed while disconnected ${Date.now()}`;
  await postMessage({ channel: "demo-help", author: "demo-powder", content: text, intent: "chitchat" });
  await page.waitForTimeout(3000);
  expect(calls).toBeGreaterThan(1);

  await page.unroute("**/api/stream*");
  await expect(page.getByTitle("Live: streaming from Discord")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(text)).toHaveCount(1);
});

test("SR-070 a tab too far behind to replay resyncs instead of missing events", async ({ page }) => {
  // The e2e API runs with REPLAY_MAX=300. Drop the stream, let 400 events go
  // by (no-op filler plus one real message), then let it reconnect.
  await page.route("**/api/stream*", (route) => route.fulfill({ status: 502, body: "Bad Gateway" }));
  await page.goto("/");
  await expect(page.getByText(/^hi all! how do i connect my node app/)).toBeVisible();
  // The message comes after the filler, past the cap: a capped replay (the old
  // behavior) would stop before reaching it.
  await sql("insert into events (type, ref_id) select 'noop', g::text from generate_series(1, 400) g");
  const text = `posted while far behind ${Date.now()}`;
  await postMessage({ channel: "demo-help", author: "demo-powder", content: text, intent: "chitchat" });
  await expect(page.getByText(text)).toHaveCount(0);

  await page.unroute("**/api/stream*");
  await expect(page.getByTitle("Live: streaming from Discord")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(text)).toHaveCount(1);
  // And it's live again afterwards.
  const after = `live after resync ${Date.now()}`;
  await postMessage({ channel: "demo-help", author: "demo-powder", content: after, intent: "chitchat" });
  await expect(page.getByText(after)).toBeVisible();
});

test("SR-070 the API sends a resync frame, not a partial replay, past the cap", async () => {
  const [{ id }] = await sql<{ id: string }>("select coalesce(max(id), 0) as id from events");
  await sql("insert into events (type, ref_id) select 'noop', g::text from generate_series(1, 400) g");
  const frames = await sseFrames(`${API_URL}/api/stream?since=${id}`, 1500);
  expect(frames.map((f) => f.event)).toEqual(["resync"]);
});

/** Read an SSE stream for `ms` and return its named frames (pings excluded). */
async function sseFrames(url: string, ms: number): Promise<{ event: string; id: string | null }[]> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  let text = "";
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value);
    }
  } catch (err) {
    if ((err as Error).name !== "AbortError") throw err;
  } finally {
    clearTimeout(timer);
  }
  return text
    .split(/\r?\n\r?\n/)
    .map((block) => ({ event: /^event: (.+)$/m.exec(block)?.[1] ?? "", id: /^id: (.+)$/m.exec(block)?.[1] ?? null }))
    .filter((f) => f.event && f.event !== "ping");
}

/** Read an SSE stream for `ms` and return the ids of the frames received. */
async function sseIds(url: string, headers: Record<string, string>, ms: number): Promise<number[]> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  const ids: number[] = [];
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal });
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      for (const m of decoder.decode(value).matchAll(/^id: (\d+)$/gm)) ids.push(Number(m[1]));
    }
  } catch (err) {
    if ((err as Error).name !== "AbortError") throw err;
  } finally {
    clearTimeout(timer);
  }
  return ids;
}

test("SR-031 a reconnect still receives an event that committed after a newer one", async () => {
  // Two concurrent transactions: A takes the lower id but commits second.
  const a = new pg.Client({ connectionString: E2E_DB });
  const b = new pg.Client({ connectionString: E2E_DB });
  await a.connect();
  await b.connect();
  try {
    await a.query("begin");
    const aId = Number((await a.query("insert into events (type, ref_id) values ('ticket.changed', '1') returning id")).rows[0].id);
    const bId = Number((await b.query("insert into events (type, ref_id) values ('ticket.changed', '2') returning id")).rows[0].id);
    await a.query("commit");
    expect(bId).toBeGreaterThan(aId);

    // A browser that had already received B (the newest id) drops and reconnects.
    const ids = await sseIds(`${API_URL}/api/stream`, { "Last-Event-ID": String(bId) }, 2500);
    expect(ids, `replay after Last-Event-ID ${bId} must include the late-committing ${aId}`).toContain(aId);
  } finally {
    await a.end();
    await b.end();
  }
});

test("SR-104 scrolled up, the feed stays put and offers the new messages instead of jumping", async ({ page }) => {
  await openDashboard(page);
  // Enough extra messages that #help overflows the viewport whatever the seed holds.
  for (let i = 0; i < 12; i++) await postMessage({ channel: "demo-help", author: "demo-powder", content: `filler message ${i} to make the feed scroll` });
  await expect(page.getByText("filler message 11 to make the feed scroll")).toBeVisible();

  const scroller = page.locator("main div.overflow-y-auto");
  await scroller.evaluate((el) => {
    el.scrollTop = 0;
    el.dispatchEvent(new Event("scroll"));
  });
  const text = `arrived while reading ${Date.now()}`;
  await postMessage({ channel: "demo-help", author: "demo-powder", content: text });
  const pill = page.getByRole("button", { name: "1 new message ↓" });
  await expect(pill).toBeVisible();
  expect(await scroller.evaluate((el) => el.scrollTop)).toBeLessThan(50);

  await pill.click();
  await expect(pill).toBeHidden();
  await expect(page.getByText(text)).toBeInViewport();
});

test("SR-105 a channel opened earlier shows an unread dot when a message arrives there", async ({ page }) => {
  await openDashboard(page);
  const nav = page.locator("nav:visible").first();
  const general = nav.getByRole("button", { name: /general$/ });
  await general.click();
  await expect(page.getByText("$MOONBAG launching NOW").first()).toBeVisible();
  await nav.getByRole("button", { name: /help$/ }).click();
  await expect(general.getByTitle("New messages")).toHaveCount(0);

  const text = `unread e2e message ${Date.now()}`;
  await postMessage({ channel: "demo-general", author: "demo-powder", content: text });
  await expect(general.getByTitle("New messages")).toBeVisible();

  await general.click();
  await expect(page.getByText(text)).toBeVisible();
  await expect(general.getByTitle("New messages")).toHaveCount(0);
});
