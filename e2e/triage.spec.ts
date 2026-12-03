// SR-007 – SR-011, SR-069, SR-100: the triage panel (order, filters, sort) and incident banner. See TESTING.md.
import { sql } from "./db.js";
import { expect, openDashboard, panel, test } from "./helpers.js";

test("SR-007 tickets: urgent first, a scam aimed at the asker counts as high, a wrong answer leads only within its priority", async ({ page }) => {
  await openDashboard(page);
  const rows = panel(page).getByRole("button").filter({ hasText: /#\d+/ });
  await expect(rows).toHaveCount(5);
  // Seed: scallywag-a-scammer (posing as "Railway Support") replied to newton-a-newcomer's question (#1, low) with a scam, which
  // raises #1 to the high level: below the urgent outage, above the other high tickets.
  await expect(rows.nth(0)).toContainText("Production 502s after deploy");
  await expect(rows.nth(0)).toContainText("URGENT", { ignoreCase: true });
  await expect(rows.nth(1)).toContainText("Connecting app to Postgres");
  await expect(rows.nth(1)).toContainText("🚨 SCAM");

  // A scam from outside this ticket's conversation (here, a day before it opened) doesn't count.
  // Then #1 is just a low ticket with a wrong answer: below urgent, high and medium,
  // but above another low ticket that was updated more recently.
  await sql("update messages set created_at = now() - interval '1 day' where author_id = 'demo-scallywag'");
  await sql("update tickets set priority = 'low' where id = 2");
  await sql("update tickets set updated_at = now() - interval '1 hour' where id = 1");
  await sql("insert into events (type, ref_id) values ('ticket.changed', '1'), ('ticket.changed', '2')");
  await expect(rows.nth(0)).toContainText("Production 502s after deploy");
  await expect(rows.nth(0)).not.toContainText("🚨");
  await expect(rows.nth(3)).toContainText("Connecting app to Postgres");
  await expect(rows.nth(3)).toContainText("possibly wrong answer");
  await expect(rows.nth(4)).toContainText("Duplicate Pro plan charge");
});

test("SR-008 the Closed filter lists resolved and dismissed tickets", async ({ page }) => {
  await openDashboard(page);
  await panel(page).getByRole("button", { name: "Closed" }).click();
  // The seed's eight weeks of history are all resolved.
  await expect(panel(page).getByText("Prisma can't reach Postgres")).toBeVisible();
  await expect(panel(page).getByText("Production 502s after deploy")).toHaveCount(0);
});

test("SR-009 bad actors are ranked by risk and the scammer is flagged", async ({ page }) => {
  await openDashboard(page);
  await panel(page).getByRole("button", { name: /^Bad actors/ }).click();
  const p = panel(page);
  await expect(p.getByText("scallywag-a-scammer")).toBeVisible();
  // The scammer (one confident scam, 33) and the spammer (two floods plus a scam
  // they edited away, 68) are over 25; the troll (21) isn't.
  await expect(p.getByText("FLAGGED")).toHaveCount(2);
  await expect(p.getByText("trinny-a-troll")).toBeVisible();
  await expect(p.getByText("sparticus-a-spammer")).toBeVisible();
  // Without the moderator token, actions are visible but disabled.
  await expect(p.getByRole("button", { name: "Timeout 10m" }).first()).toBeDisabled();
});

test("SR-010 the Unanswered filter lists tickets tagged no reply, in ticket order, and an answer removes one live", async ({ page }) => {
  await openDashboard(page);
  const p = panel(page);
  // exact: short labels match as substrings otherwise (see e2e/README.md).
  await p.getByRole("button", { name: "Unanswered", exact: true }).click();
  const rows = p.getByRole("button").filter({ hasText: /#\d+/ });
  // #1 has the wrong answer, so it isn't "no reply"; the seed's closed history is excluded too.
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toContainText("Production 502s after deploy");
  await expect(rows.nth(3)).toContainText("Duplicate Pro plan charge");
  await expect(p.getByText("Connecting app to Postgres")).toHaveCount(0);
  await expect(p.getByText("no reply")).toHaveCount(4);

  // Someone answers #2: it leaves the filter live.
  await sql("update tickets set answer_state = 'answered', updated_at = now() where id = 2");
  await sql("insert into events (type, ref_id) values ('ticket.changed', '2')");
  await expect(rows).toHaveCount(3);
  await expect(p.getByText("Duplicate Pro plan charge")).toHaveCount(0);

  // Every active ticket answered: the empty state.
  await sql("update tickets set answer_state = 'unverified', updated_at = now() where id in (3, 4, 5)");
  await sql("insert into events (type, ref_id) values ('ticket.changed', '3'), ('ticket.changed', '4'), ('ticket.changed', '5')");
  await expect(p.getByText("Every active ticket has a reply.")).toBeVisible();

  // The wrong answer still shows on its card under Active.
  await p.getByRole("button", { name: "Active", exact: true }).click();
  await expect(rows.filter({ hasText: "Connecting app to Postgres" })).toContainText("possibly wrong answer");
});

test("SR-098 every Active ticket tagged no reply is under Unanswered, whatever its priority or thread, and a replied-to one isn't", async ({ page }) => {
  await openDashboard(page);
  const p = panel(page);
  const rows = p.getByRole("button").filter({ hasText: /#\d+/ });
  // #1 (low) loses its wrong answer and is "no reply" again; a moderator opens a
  // thread on #2 (medium) and nobody has replied there yet; #5 (high) gets an answer.
  await sql("update tickets set answer_state = 'unanswered', updated_at = now() where id = 1");
  await sql("update tickets set status = 'open', discord_thread_id = 'e2e-thread-2', updated_at = now() where id = 2");
  await sql("update tickets set answer_state = 'answered', updated_at = now() where id = 5");
  await sql("insert into events (type, ref_id) values ('ticket.changed', '1'), ('ticket.changed', '2'), ('ticket.changed', '5')");

  // Active: five tickets, four of them tagged "no reply".
  await expect(rows.filter({ hasText: "Healthchecks failing in us-west" })).toContainText("answered");
  await expect(rows).toHaveCount(5);
  await expect(rows.filter({ hasText: "no reply" })).toHaveCount(4);

  // Unanswered: exactly those four, including the low and the threaded medium one.
  await p.getByRole("button", { name: "Unanswered", exact: true }).click();
  await expect(rows).toHaveCount(4);
  await expect(rows.filter({ hasText: "no reply" })).toHaveCount(4);
  await expect(rows.filter({ hasText: "Connecting app to Postgres" })).toContainText("LOW", { ignoreCase: true });
  await expect(rows.filter({ hasText: "Duplicate Pro plan charge" })).toContainText("● thread open");
  await expect(p.getByText("Healthchecks failing in us-west")).toHaveCount(0);

  // A reply on the threaded ticket is linked and checked: it leaves Unanswered live.
  await sql("update tickets set answer_state = 'unverified', updated_at = now() where id = 2");
  await sql("insert into events (type, ref_id) values ('ticket.changed', '2')");
  await expect(rows).toHaveCount(3);
  await expect(p.getByText("Duplicate Pro plan charge")).toHaveCount(0);
});

test("SR-011 the incident banner shows when 3 people report deploy problems", async ({ page }) => {
  await openDashboard(page);
  await expect(page.getByText("Possible incident: deploy")).toBeVisible();
  await expect(page.getByText(/3 people reported deploy problems/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark resolved" })).toBeDisabled();
});

test("SR-068 clicking a bad actor opens their profile: risk chart, flagged messages first, then history", async ({ page }) => {
  await openDashboard(page);
  await panel(page).getByRole("button", { name: /^Bad actors/ }).click();
  await panel(page).getByRole("button", { name: /scallywag-a-scammer/ }).click();
  const profile = page.getByRole("complementary", { name: "Profile: scallywag-a-scammer" });
  await expect(profile).toBeVisible();
  await expect(profile.getByRole("img", { name: /Risk over time/ })).toBeVisible();
  await expect(profile.getByText("Flagged messages (1)")).toBeVisible();
  await expect(profile.getByText(/\+33\.3 risk/)).toBeVisible();

  // A new flagged message streams in: the profile refetches without reopening.
  const [m] = await sql<{ id: string }>(
    `insert into messages (discord_id, channel_id, author_id, content, created_at, analysis_status)
     values ('e2e-scam-2', 'demo-general', 'demo-scallywag', 'free nitro for the first 10 people, claim at disc0rd-gift.ru', now(), 'done') returning id`,
  );
  await sql(
    `insert into analyses (message_id, sentiment, intent, labels, label_confidence, rationale, source, model, latency_ms)
     values ($1, 0.4, 'abuse', '{scam_phishing}', '{"scam_phishing": 0.9}', 'e2e fixture', 'llm', 'seed', 1)`,
    [m!.id],
  );
  await sql("insert into risk_events (author_id, message_id, delta, labels) values ('demo-scallywag', $1, 31.5, '{scam_phishing}')", [m!.id]);
  await sql(`update authors set risk_score = risk_score + 31.5, label_counts = '{"scam_phishing": 2}' where id = 'demo-scallywag'`);
  await sql("insert into events (type, ref_id) values ('message.created', $1), ('author.changed', 'demo-scallywag')", [m!.id]);
  await expect(profile.getByText("Flagged messages (2)")).toBeVisible();
  // Flagged section comes before the full history, newest first.
  await expect(profile.getByText(/free nitro/).first()).toBeVisible();
  await expect(profile.getByText(/^All messages \(2/)).toBeVisible();

  await profile.getByRole("button", { name: "Close" }).click();
  await expect(profile).toBeHidden();
});

test("SR-069 a 🚨 ticket shows the scam message itself, and its poster opens their profile", async ({ page }) => {
  await openDashboard(page);
  await panel(page).getByRole("button").filter({ hasText: "Connecting app to Postgres" }).click();
  const drawer = page.locator("aside").filter({ has: page.getByRole("heading", { name: "Connecting app to Postgres" }) });
  await expect(drawer.getByText(/Someone posted a scam-labeled message aimed at newton-a-newcomer/)).toBeVisible();
  await expect(drawer.getByText(/Official Railway Support here\. DM me your account email and API token/)).toBeVisible();
  await drawer.getByRole("button", { name: "scallywag-a-scammer" }).click();
  await expect(page.getByRole("complementary", { name: "Profile: scallywag-a-scammer" })).toBeVisible();
});

test("SR-100 Newest sorts tickets by when they were opened, across filters, live updates and a reload", async ({ page }) => {
  // Opened, newest first: #2, #1, #5, #4, #3. Priority order starts with #3 (urgent).
  await sql(
    "update tickets set created_at = now() - (case id when 2 then 1 when 1 then 5 when 5 then 10 when 4 then 30 else 50 end) * interval '1 minute' where id <= 5",
  );
  await openDashboard(page);
  const p = panel(page);
  const sort = p.getByLabel("Sort tickets");
  const rows = p.getByRole("button").filter({ hasText: /#\d+/ });
  await expect(rows).toHaveCount(5);
  await expect(rows.nth(0)).toContainText("Production 502s after deploy");
  await expect(sort).toHaveValue("priority");

  await sort.selectOption("Newest");
  const newest = ["Duplicate Pro plan charge", "Connecting app to Postgres", "Healthchecks failing in us-west", "502 errors after deploy", "Production 502s after deploy"];
  for (const [i, title] of newest.entries()) await expect(rows.nth(i)).toContainText(title);
  // The card shows the time the list is sorted by.
  await expect(rows.nth(0)).toContainText(/opened \d+m ago/);

  // Live: new activity on an old ticket doesn't move it; a new ticket lands on top.
  await sql("update tickets set updated_at = now() where id = 3");
  const [t] = await sql<{ id: number }>(
    "insert into tickets (title, category, priority, summary, author_id, channel_id) values ('Brand new question', 'other', 'low', 'e2e', 'demo-newton', 'demo-help') returning id",
  );
  await sql("insert into events (type, ref_id) values ('ticket.changed', '3'), ('ticket.changed', $1)", [String(t!.id)]);
  await expect(rows).toHaveCount(6);
  await expect(rows.nth(0)).toContainText("Brand new question");
  await expect(rows.nth(5)).toContainText("Production 502s after deploy");

  // One setting for every filter: Unanswered (no #1, it has a wrong answer) keeps Newest.
  await p.getByRole("button", { name: "Unanswered", exact: true }).click();
  await expect(sort).toHaveValue("newest");
  await expect(rows).toHaveCount(5);
  await expect(rows.nth(0)).toContainText("Brand new question");
  await expect(rows.nth(1)).toContainText("Duplicate Pro plan charge");
  await expect(rows.nth(4)).toContainText("Production 502s after deploy");

  // Remembered in this browser across a reload.
  await page.reload();
  await expect(page.getByTitle("Live: streaming from Discord")).toBeVisible();
  await expect(sort).toHaveValue("newest");
  await expect(rows.nth(0)).toContainText("Brand new question");

  // Back to Priority: the urgent ticket leads again and the card shows last activity.
  await sort.selectOption("Priority");
  await expect(rows.nth(0)).toContainText("Production 502s after deploy");
  await expect(rows.nth(0)).not.toContainText("opened");
});
