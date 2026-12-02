// SR-084: Sign in with Discord. Discord can't be driven from a test, so this
// checks the pieces around it: the permission rule, sessions signed by the API
// (minted here with the same SESSION_SECRET, as the callback would), the
// dashboard picking a session up from the URL, and the audit log naming the
// moderator. The OAuth round trip itself is SR-085 (live).
import { SESSION_SECRET } from "./constants.js";
import { API_URL } from "./constants.js";
import { expect, openDashboard, panel, test } from "./helpers.js";

process.env.SESSION_SECRET = SESSION_SECRET;

test("SR-084 only owners and members with Administrator, Manage Server or Timeout Members count as moderators", async () => {
  const { canModerate } = await import("../apps/api/src/auth.js");
  const guild = (permissions: bigint, owner = false) => ({ id: "g", owner, permissions: permissions.toString() });
  expect(canModerate(undefined)).toBe(false); // not in the server
  expect(canModerate(guild(0n))).toBe(false);
  expect(canModerate(guild(1n << 11n))).toBe(false); // Send Messages only
  expect(canModerate(guild(0n, true))).toBe(true);
  expect(canModerate(guild(1n << 3n))).toBe(true);
  expect(canModerate(guild(1n << 5n))).toBe(true);
  expect(canModerate(guild(1n << 40n))).toBe(true);
});

test("SR-084 the API accepts a signed session, and rejects tampered or expired ones", async ({ request }) => {
  const { issueSession } = await import("../apps/api/src/auth.js");
  const check = (token: string) => request.post(`${API_URL}/api/admin/check`, { headers: { Authorization: `Bearer ${token}` } });
  const good = issueSession({ id: "111", name: "Mod Mia", avatar: null });
  const res = await check(good);
  expect(res.status()).toBe(200);
  expect((await res.json()).moderator).toMatchObject({ id: "111", name: "Mod Mia", via: "discord" });

  const [payload, mac] = good.split(".");
  const forged = Buffer.from(JSON.stringify({ sub: "111", name: "Mod Mia", avatar: null, exp: Date.now() + 1e12 })).toString("base64url");
  expect((await check(`${forged}.${mac}`)).status()).toBe(401);
  expect((await check(`${payload}.${mac}x`)).status()).toBe(401);
  expect((await check(issueSession({ id: "111", name: "Mod Mia", avatar: null }, Date.now() - 13 * 3_600_000))).status()).toBe(401);
  // Discord sign-in isn't configured in the e2e API, so starting it says so.
  expect((await request.get(`${API_URL}/api/auth/config`)).ok()).toBe(true);
  expect((await (await request.get(`${API_URL}/api/auth/config`)).json()).discord).toBe(false);
});

test("SR-084 a session in the URL signs the dashboard in, strips the fragment, and actions are logged under the moderator", async ({ page }) => {
  const { issueSession } = await import("../apps/api/src/auth.js");
  const session = issueSession({ id: "111", name: "Mod Mia", avatar: null });
  await page.goto(`/#session=${session}`);
  await expect(page.getByRole("button", { name: "⚙ Admin" })).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");

  await page.getByRole("button", { name: "⚙ Admin" }).click();
  await expect(page.getByText("Signed in as Mod Mia")).toBeVisible();
  await expect(page.getByText(/via Discord/)).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();

  // An action is recorded with who asked.
  await panel(page).getByRole("button", { name: /^Bad actors/ }).click();
  await panel(page).locator("div.border-b").filter({ hasText: "scallywag-a-scammer" }).getByRole("button", { name: "Timeout 10m" }).click();
  await panel(page).getByRole("button", { name: "Audit" }).click();
  await expect(panel(page).getByText("by Mod Mia").first()).toBeVisible();

  // Signing out forgets the session.
  await page.getByRole("button", { name: "⚙ Admin" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "🔑 Admin" })).toBeVisible();
});

test("SR-084 a refused sign-in shows Discord's reason", async ({ page }) => {
  await page.goto(`/#signin_error=${encodeURIComponent("Sam isn't a moderator in the server")}`);
  await expect(page.getByText("Sam isn't a moderator in the server")).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
});
