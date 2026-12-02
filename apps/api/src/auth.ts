// Moderator sign-in. Two ways to prove you're a moderator, both sent as
// `Authorization: Bearer <credential>`:
//
//   1. Sign in with Discord (the normal way). OAuth2 with the `identify` and
//      `guilds` scopes; you're a moderator if, in the watched server (GUILD_ID),
//      you're the owner or your roles give Administrator, Manage Server or
//      Timeout Members. Same people who can moderate in Discord, no separate
//      list to keep. The API then issues a session: a signed token (HMAC with
//      SESSION_SECRET) carrying your Discord id, name and avatar, valid 12 h.
//      It's handed to the dashboard in the URL fragment (never sent to a
//      server, not logged) and kept in localStorage like the old token.
//   2. ADMIN_TOKEN, the shared secret from before: kept for scripts, the e2e
//      tests and as a break-glass when Discord login isn't configured (PR
//      environments: Discord only redirects to registered URLs).
//
// Every moderator action records who asked (mod_actions.requested_by).
// See /docs/decisions#moderator-auth.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { liveIntegrations, optionalEnv } from "@radar/shared";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";

export type Moderator = { id: string; name: string; avatar: string | null; via: "discord" | "token" };
export type AuthEnv = { Variables: { moderator: Moderator } };

/** How long a Discord sign-in lasts. Permissions are checked at sign-in, so this bounds how long a demoted moderator keeps access. */
export const SESSION_HOURS = 12;
const STATE_COOKIE = "radar_oauth";
const SCOPES = "identify guilds";
// Discord permission bits (https://discord.com/developers/docs/topics/permissions).
const ADMINISTRATOR = 1n << 3n;
const MANAGE_GUILD = 1n << 5n;
const MODERATE_MEMBERS = 1n << 40n;

const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const secret = () => optionalEnv("SESSION_SECRET");
const sign = (data: string) => createHmac("sha256", secret()).update(data).digest("base64url");

/**
 * Off in PR environments even though they copy the credentials: Discord only
 * redirects to registered URLs, and a preview's generated domain isn't one, so
 * the button would fail with "Invalid OAuth2 redirect_uri". Previews use the admin token.
 */
export function discordLoginConfigured(): boolean {
  return liveIntegrations() && Boolean(optionalEnv("DISCORD_CLIENT_ID") && optionalEnv("DISCORD_CLIENT_SECRET") && secret() && optionalEnv("GUILD_ID"));
}

/** `<payload>.<signature>`; payload is base64url JSON. */
export function issueSession(m: Omit<Moderator, "via">, now = Date.now()): string {
  const payload = b64(JSON.stringify({ sub: m.id, name: m.name, avatar: m.avatar, exp: now + SESSION_HOURS * 3_600_000 }));
  return `${payload}.${sign(payload)}`;
}

export function verifySession(token: string, now = Date.now()): Moderator | null {
  if (!secret()) return null;
  const [payload, mac] = token.split(".");
  if (!payload || !mac) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const p = JSON.parse(Buffer.from(payload, "base64url").toString()) as { sub: string; name: string; avatar: string | null; exp: number };
    return p.exp > now ? { id: p.sub, name: p.name, avatar: p.avatar, via: "discord" } : null;
  } catch {
    return null;
  }
}

/** A short-lived signed value (OAuth state that has to carry who started the flow). */
export function seal(data: Record<string, unknown>, ttlMs: number, now = Date.now()): string {
  const payload = b64(JSON.stringify({ ...data, exp: now + ttlMs }));
  return `${payload}.${sign(payload)}`;
}

export function unseal<T extends Record<string, unknown>>(token: string, now = Date.now()): T | null {
  if (!secret()) return null;
  const [payload, mac] = token.split(".");
  if (!payload || !mac) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString()) as T & { exp: number };
    return data.exp > now ? data : null;
  } catch {
    return null;
  }
}

function fromAdminToken(token: string): Moderator | null {
  const admin = optionalEnv("ADMIN_TOKEN");
  if (!admin) return null;
  const a = Buffer.from(admin);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b) ? { id: "admin-token", name: "Admin token", avatar: null, via: "token" } : null;
}

export const moderatorFrom = (token: string): Moderator | null => fromAdminToken(token) ?? verifySession(token);

/** Requires a moderator; puts it on the context as `moderator`. */
export const requireModerator: MiddlewareHandler<AuthEnv> = async (c, next) => {
  const token = c.req.header("Authorization")?.match(/^Bearer (.+)$/)?.[1];
  const mod = token ? moderatorFrom(token) : null;
  if (!mod) return c.json({ error: "Sign in as a moderator first." }, 401);
  c.set("moderator", mod);
  await next();
};

/** The dashboard origins a sign-in may return to (CORS_ORIGINS, plus localhost in dev). Anything else could steal the token. */
export function allowedReturn(url: string | undefined): string | null {
  if (!url) return null;
  let origin: string;
  try {
    origin = new URL(url).origin;
  } catch {
    return null;
  }
  const allowed = optionalEnv("CORS_ORIGINS", "http://localhost:5173")
    .split(",")
    .map((o) => o.trim().replace(/\/$/, ""));
  return allowed.includes(origin) ? origin : null;
}

/** The API's public URL (PUBLIC_API_URL on Railway), for OAuth callbacks. */
export const publicApiUrl = (c: Context) => optionalEnv("PUBLIC_API_URL", new URL(c.req.url).origin).replace(/\/$/, "");
/** The callback URL registered in the Discord developer portal. */
const redirectUri = (c: Context) => `${publicApiUrl(c)}/api/auth/discord/callback`;

type DiscordGuild = { id: string; owner: boolean; permissions: string };
type DiscordUser = { id: string; username: string; global_name: string | null; avatar: string | null };

/** Whether this partial guild (from /users/@me/guilds) makes the user a moderator. */
export function canModerate(guild: DiscordGuild | undefined): boolean {
  if (!guild) return false;
  if (guild.owner) return true;
  const p = BigInt(guild.permissions);
  return (p & (ADMINISTRATOR | MANAGE_GUILD | MODERATE_MEMBERS)) !== 0n;
}

export function mountAuth(app: Hono<AuthEnv>): void {
  app.get("/api/auth/me", requireModerator, (c) => c.json(c.get("moderator")));

  // Step 1: send the browser to Discord, remembering where to come back to.
  app.get("/api/auth/discord", (c) => {
    const back = allowedReturn(c.req.query("return"));
    if (!discordLoginConfigured()) return c.text("Discord sign-in isn't configured here. Use the admin token.", 503);
    if (!back) return c.text("Unknown return address.", 400);
    const state = b64(randomBytes(16));
    setCookie(c, STATE_COOKIE, `${state}.${sign(state + back)}.${b64(back)}`, {
      httpOnly: true,
      secure: new URL(redirectUri(c)).protocol === "https:",
      sameSite: "Lax", // sent on Discord's top-level redirect back to us
      path: "/api/auth",
      maxAge: 600,
    });
    const url = new URL("https://discord.com/oauth2/authorize");
    url.search = new URLSearchParams({ client_id: optionalEnv("DISCORD_CLIENT_ID"), response_type: "code", redirect_uri: redirectUri(c), scope: SCOPES, state, prompt: "none" }).toString();
    return c.redirect(url.toString());
  });

  // Step 2: Discord sends the browser back with a code. Exchange it, check the
  // member's permissions in the server, and hand the dashboard a session.
  app.get("/api/auth/discord/callback", async (c) => {
    const [state, mac, backB64] = (getCookie(c, STATE_COOKIE) ?? "").split(".");
    deleteCookie(c, STATE_COOKIE, { path: "/api/auth" });
    const back = backB64 ? Buffer.from(backB64, "base64url").toString() : "";
    if (!state || !mac || state !== c.req.query("state") || sign(state + back) !== mac || !allowedReturn(back)) {
      return c.text("Sign-in expired or was tampered with. Start again from the dashboard.", 400);
    }
    const fail = (reason: string) => c.redirect(`${back}/#signin_error=${encodeURIComponent(reason)}`);
    const code = c.req.query("code");
    if (!code) return fail(c.req.query("error_description") ?? "Discord sign-in was cancelled.");

    const tokenRes = await fetch("https://discord.com/api/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: optionalEnv("DISCORD_CLIENT_ID"),
        client_secret: optionalEnv("DISCORD_CLIENT_SECRET"),
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri(c),
      }),
    });
    if (!tokenRes.ok) {
      console.error(`[auth] token exchange failed: ${tokenRes.status} ${await tokenRes.text()}`);
      return fail("Discord didn't accept the sign-in. Try again.");
    }
    const { access_token } = (await tokenRes.json()) as { access_token: string };
    const headers = { Authorization: `Bearer ${access_token}` };
    const [userRes, guildsRes] = await Promise.all([fetch("https://discord.com/api/users/@me", { headers }), fetch("https://discord.com/api/users/@me/guilds", { headers })]);
    if (!userRes.ok || !guildsRes.ok) return fail("Couldn't read your Discord profile. Try again.");
    const user = (await userRes.json()) as DiscordUser;
    const guilds = (await guildsRes.json()) as DiscordGuild[];
    const name = user.global_name || user.username;

    if (!canModerate(guilds.find((g) => g.id === optionalEnv("GUILD_ID")))) {
      console.log(`[auth] ${user.username} (${user.id}) refused: not a moderator in the server`);
      return fail(`${name} isn't a moderator in the server (needs Administrator, Manage Server or Timeout Members).`);
    }
    const avatar = user.avatar ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=64` : null;
    console.log(`[auth] ${user.username} (${user.id}) signed in`);
    return c.redirect(`${back}/#session=${issueSession({ id: user.id, name, avatar })}`);
  });
}
