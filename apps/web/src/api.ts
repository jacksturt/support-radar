export const API_URL = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "") || "http://localhost:8787";

const TOKEN_KEY = "radar.adminToken";
export function getToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
}
export function setToken(token: string) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // storage unavailable: token lives for this session only
  }
}

/** Where "Sign in with Discord" starts; the API sends the browser back here with #session=… */
export const discordSignInUrl = () => `${API_URL}/api/auth/discord?return=${encodeURIComponent(window.location.origin)}`;

/**
 * After Discord sign-in the API redirects to `/#session=<token>` (or
 * `#signin_error=<reason>`). Store the session and clear the fragment so it
 * isn't bookmarked or shared. Returns the error, if any.
 */
export function takeSignInFromUrl(): { error: string | null; notice: string | null } {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const session = params.get("session");
  const error = params.get("signin_error") ?? params.get("linear_error");
  const linked = params.get("linear") === "connected";
  if (!session && !error && !linked) return { error: null, notice: null };
  if (session) setToken(session);
  history.replaceState(null, "", window.location.pathname + window.location.search);
  return { error, notice: linked ? "Linear connected: issues you create from Sturt's Station are assigned to you." : null };
}

export type Moderator = { id: string; name: string; avatar: string | null; via: "discord" | "token"; linear?: { name: string } | null };
/** What this environment offers (GET /api/auth/config). */
export type AuthConfig = { discord: boolean; linearLogin: boolean; linear: boolean };

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown; admin?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  if (init.admin) headers.Authorization = `Bearer ${getToken()}`;
  const res = await fetch(`${API_URL}${path}`, {
    method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  if (!res.ok) {
    let message = res.statusText;
    try {
      message = ((await res.json()) as { error?: string }).error ?? message;
    } catch {
      // non-JSON error body
    }
    if (res.status === 401) message = "Not signed in as a moderator (or the sign-in expired). Sign in from the Admin panel.";
    throw new ApiError(res.status, message);
  }
  return res.json() as Promise<T>;
}
