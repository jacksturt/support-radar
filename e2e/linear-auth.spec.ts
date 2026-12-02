// SR-090: Connect Linear. The e2e API has Linear off (no API key), so this
// checks everything around Linear itself: the stored link shows on the
// moderator, Disconnect removes it, the OAuth state is sealed, and "Create
// Linear issue" refuses cleanly (and is hidden) where Linear isn't connected.
// Creating and assigning a real issue is SR-091 (live).
import { sql, E2E_DB } from "./db.js";
import { API_URL, SESSION_SECRET } from "./constants.js";
import { expect, openDashboard, panel, test } from "./helpers.js";

process.env.DATABASE_URL = E2E_DB;
process.env.SESSION_SECRET = SESSION_SECRET;

test("SR-090 a linked Linear account shows on the moderator and Disconnect removes it", async ({ request }) => {
  const { issueSession } = await import("../apps/api/src/auth.js");
  const auth = { Authorization: `Bearer ${issueSession({ id: "111", name: "Mod Mia", avatar: null })}` };
  const check = async () => (await (await request.post(`${API_URL}/api/admin/check`, { headers: auth })).json()).moderator;

  expect((await check()).linear).toBeNull();
  await sql("insert into moderator_links (discord_id, linear_user_id, linear_name) values ('111', 'lin-user-1', 'Mia Linear')");
  expect((await check()).linear).toEqual({ name: "Mia Linear" });

  expect((await request.delete(`${API_URL}/api/auth/linear`, { headers: auth })).ok()).toBe(true);
  expect((await check()).linear).toBeNull();
  expect(await sql("select * from moderator_links")).toHaveLength(0);

  // The admin token has no Discord identity to link to.
  const token = { Authorization: "Bearer e2e-admin-token" };
  expect((await (await request.post(`${API_URL}/api/admin/check`, { headers: token })).json()).moderator.linear).toBeNull();
});

test("SR-090 the OAuth state is sealed: tampered or expired state is refused", async ({ request }) => {
  const { seal, unseal } = await import("../apps/api/src/auth.js");
  const state = seal({ sub: "111", back: "http://localhost:5174" }, 60_000);
  expect(unseal<{ sub: string }>(state)?.sub).toBe("111");
  const [payload, mac] = state.split(".");
  const forged = Buffer.from(JSON.stringify({ sub: "999", back: "http://localhost:5174", exp: Date.now() + 60_000 })).toString("base64url");
  expect(unseal(`${forged}.${mac}`)).toBeNull();
  expect(unseal(`${payload}.x${mac}`)).toBeNull();
  expect(unseal(seal({ sub: "111" }, 60_000, Date.now() - 120_000))).toBeNull();

  const res = await request.get(`${API_URL}/api/auth/linear/callback?code=x&state=${forged}.${mac}`, { maxRedirects: 0 });
  expect(res.status()).toBe(400);
});

test("SR-090 where Linear isn't connected: no button, start and create refuse with a reason", async ({ page, request }) => {
  const { issueSession } = await import("../apps/api/src/auth.js");
  const session = issueSession({ id: "111", name: "Mod Mia", avatar: null });
  const auth = { Authorization: `Bearer ${session}` };

  expect(await (await request.get(`${API_URL}/api/auth/config`)).json()).toEqual({ discord: false, linearLogin: false, linear: false });
  const start = await request.post(`${API_URL}/api/auth/linear/start`, { headers: auth, data: { return: "http://localhost:5174" } });
  expect(start.status()).toBe(503);
  const create = await request.post(`${API_URL}/api/tickets/1/linear`, { headers: auth });
  expect(create.status()).toBe(409);
  expect((await create.json()).error).toMatch(/Linear isn't connected/);

  await page.goto(`/#session=${session}`);
  await expect(page.getByRole("button", { name: "⚙ Admin" })).toBeVisible();
  await panel(page).getByRole("button").filter({ hasText: "Production 502s after deploy" }).click();
  await expect(page.getByText("✓ Thread open in Discord").or(page.getByRole("button", { name: "Open ticket thread in Discord" }))).toBeVisible();
  await expect(page.getByRole("button", { name: /Create Linear issue/ })).toHaveCount(0);
});

test("SR-090 coming back from Linear shows what happened", async ({ page }) => {
  await page.goto("/#linear=connected");
  await expect(page.getByText(/Linear connected: issues you create from Sturt's Station are assigned to you/)).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
  // Linear's redirect is a full page load; a hash-only change wouldn't reload, so leave the page first.
  await page.goto("about:blank");
  await page.goto(`/#linear_error=${encodeURIComponent("Linear sign-in was cancelled.")}`);
  await expect(page.getByText("Linear sign-in was cancelled.")).toBeVisible();
});
