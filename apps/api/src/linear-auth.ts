// Connect Linear: a moderator signed in with Discord links their Linear
// account once, so issues they create from the dashboard are assigned to them.
//
//   dashboard  POST /api/auth/linear/start (Bearer session)  -> { url }
//   browser    -> linear.app/oauth/authorize (scope read)    -> approve
//   Linear     -> GET /api/auth/linear/callback?code&state
//   API        exchange code, query viewer { id name }, revoke the token,
//              save moderator_links(discordId -> linearUserId), redirect to
//              <dashboard>/#linear=connected
//
// The state is sealed (signed, 10 min) with the moderator's Discord id and the
// dashboard to return to, because a browser redirect can't carry the Bearer
// header. Only the Linear user's id and name are stored: assignment needs
// nothing else, and issues are still created with the workspace API key.
// Off in PR environments (the callback isn't registered there).
import { db, liveIntegrations, optionalEnv, schema } from "@radar/shared";
import { eq } from "drizzle-orm";
import type { Context, Hono } from "hono";
import { allowedReturn, publicApiUrl, requireModerator, seal, unseal, type AuthEnv } from "./auth.js";
import { linearEnabled } from "./linear.js";

const { moderatorLinks } = schema;

export function linearLoginConfigured(): boolean {
  return liveIntegrations() && linearEnabled && Boolean(optionalEnv("LINEAR_CLIENT_ID") && optionalEnv("LINEAR_CLIENT_SECRET") && optionalEnv("SESSION_SECRET"));
}

const callbackUrl = (c: Context) => `${publicApiUrl(c)}/api/auth/linear/callback`;

/** The moderator's linked Linear user, if any. */
export async function linearLinkFor(discordId: string) {
  const [row] = await db.select().from(moderatorLinks).where(eq(moderatorLinks.discordId, discordId));
  return row ?? null;
}

export function mountLinearAuth(app: Hono<AuthEnv>): void {
  // Step 1 (fetch from the dashboard, signed in): where to send the browser.
  app.post("/api/auth/linear/start", requireModerator, async (c) => {
    const mod = c.get("moderator");
    if (!linearLoginConfigured()) return c.json({ error: "Linear sign-in isn't set up in this environment." }, 503);
    if (mod.via !== "discord") return c.json({ error: "Sign in with Discord first: the Linear account is linked to your Discord account." }, 400);
    const { return: ret } = (await c.req.json().catch(() => ({}))) as { return?: string };
    const back = allowedReturn(ret);
    if (!back) return c.json({ error: "Unknown return address." }, 400);
    const url = new URL("https://linear.app/oauth/authorize");
    url.search = new URLSearchParams({
      client_id: optionalEnv("LINEAR_CLIENT_ID"),
      redirect_uri: callbackUrl(c),
      response_type: "code",
      scope: "read",
      state: seal({ sub: mod.id, back }, 10 * 60_000),
    }).toString();
    return c.json({ url: url.toString() });
  });

  // Step 2: Linear sends the browser back with a code.
  app.get("/api/auth/linear/callback", async (c) => {
    const state = unseal<{ sub: string; back: string }>(c.req.query("state") ?? "");
    if (!state || !allowedReturn(state.back)) return c.text("Linear sign-in expired or was tampered with. Start again from the dashboard.", 400);
    const fail = (reason: string) => c.redirect(`${state.back}/#linear_error=${encodeURIComponent(reason)}`);
    const code = c.req.query("code");
    if (!code) return fail(c.req.query("error_description") ?? "Linear sign-in was cancelled.");

    const tokenRes = await fetch("https://api.linear.app/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        redirect_uri: callbackUrl(c),
        client_id: optionalEnv("LINEAR_CLIENT_ID"),
        client_secret: optionalEnv("LINEAR_CLIENT_SECRET"),
        grant_type: "authorization_code",
      }),
    });
    if (!tokenRes.ok) {
      console.error(`[linear-auth] token exchange failed: ${tokenRes.status} ${await tokenRes.text()}`);
      return fail("Linear didn't accept the sign-in. Try again.");
    }
    const { access_token } = (await tokenRes.json()) as { access_token: string };
    try {
      const res = await fetch("https://api.linear.app/graphql", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${access_token}` },
        body: JSON.stringify({ query: "{ viewer { id name } }" }),
      });
      const body = (await res.json()) as { data?: { viewer: { id: string; name: string } } };
      const viewer = body.data?.viewer;
      if (!viewer) return fail("Couldn't read your Linear profile. Try again.");
      await db
        .insert(moderatorLinks)
        .values({ discordId: state.sub, linearUserId: viewer.id, linearName: viewer.name })
        .onConflictDoUpdate({ target: moderatorLinks.discordId, set: { linearUserId: viewer.id, linearName: viewer.name, linkedAt: new Date() } });
      console.log(`[linear-auth] Discord ${state.sub} linked to Linear ${viewer.name}`);
      return c.redirect(`${state.back}/#linear=connected`);
    } finally {
      // Nothing else needs the token: revoke it so none is left lying around.
      await fetch("https://api.linear.app/oauth/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: `Bearer ${access_token}` },
        body: new URLSearchParams({ token: access_token }),
      }).catch(() => {});
    }
  });

  app.delete("/api/auth/linear", requireModerator, async (c) => {
    await db.delete(moderatorLinks).where(eq(moderatorLinks.discordId, c.get("moderator").id));
    return c.json({ ok: true });
  });
}
