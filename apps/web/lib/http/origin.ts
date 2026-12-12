/**
 * Basic CSRF guard for state-changing routes: a browser request coming from
 * another site carries an Origin header that doesn't match our host.
 *
 * Requests without an Origin header (curl, server-to-server) are allowed here;
 * from Phase 2 they also need a valid session cookie, which a cross-site
 * attacker cannot attach to a non-browser request.
 */
export function isSameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return req.headers.get("sec-fetch-site") !== "cross-site";

  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
