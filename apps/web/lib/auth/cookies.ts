import { ACCESS_TOKEN_TTL_SEC, REFRESH_TOKEN_TTL_SEC } from "./tokens";

/**
 * Cookie names + options (build prompt §12: httpOnly, Secure, SameSite=Lax).
 *
 * The refresh cookie is scoped to /api/auth, so it is only ever sent to the
 * refresh/logout endpoints, never with normal page or API requests.
 *
 * `Secure` is set whenever the request came in over HTTPS (directly, or via
 * Caddy / Cloudflare Tunnel which send x-forwarded-proto). Plain-http testing
 * on localhost or a phone on the LAN still works; any public deployment is
 * HTTPS-only, so cookies there are always Secure.
 */

export const ACCESS_COOKIE = "sahu_at";
export const REFRESH_COOKIE = "sahu_rt";
export const REFRESH_COOKIE_PATH = "/api/auth";

export interface CookieSpec {
  name: string;
  value: string;
  options: {
    httpOnly: true;
    secure: boolean;
    sameSite: "lax";
    path: string;
    maxAge: number;
  };
}

export function isHttpsRequest(req: Request): boolean {
  const forwarded = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  if (forwarded) return forwarded === "https";
  return new URL(req.url).protocol === "https:";
}

function spec(name: string, value: string, path: string, maxAge: number, secure: boolean): CookieSpec {
  return { name, value, options: { httpOnly: true, secure, sameSite: "lax", path, maxAge } };
}

export function sessionCookies(accessToken: string, refreshToken: string, secure: boolean): CookieSpec[] {
  return [
    spec(ACCESS_COOKIE, accessToken, "/", ACCESS_TOKEN_TTL_SEC, secure),
    spec(REFRESH_COOKIE, refreshToken, REFRESH_COOKIE_PATH, REFRESH_TOKEN_TTL_SEC, secure),
  ];
}

export function clearedSessionCookies(secure: boolean): CookieSpec[] {
  return [spec(ACCESS_COOKIE, "", "/", 0, secure), spec(REFRESH_COOKIE, "", REFRESH_COOKIE_PATH, 0, secure)];
}

/** Only allow same-site relative redirects after login ("/chat/…"), never "//evil.com" or "/\evil.com". */
export function safeNextPath(next: string | null | undefined, fallback = "/chat"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return fallback;
  if (next.startsWith("/api/") || next === "/login" || next === "/signup") return fallback;
  return next;
}
