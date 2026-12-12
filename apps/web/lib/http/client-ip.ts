/**
 * Best-effort client IP for rate limiting.
 *
 * Route handlers can't see the socket address, only headers. Which header is
 * trustworthy depends on what sits in front of the app:
 *   - Caddy (default compose setup): sets x-forwarded-for to the real client IP.
 *   - Cloudflare Tunnel: sets cf-connecting-ip → TRUSTED_IP_HEADER=cf-connecting-ip.
 *   - Nothing (web published directly): Next fills x-forwarded-for from the socket,
 *     but only when the client didn't send one, so a client can fake it.
 *     That is why login is ALSO limited per email address (see ratelimit.ts).
 *
 * For x-forwarded-for we take the last entry: proxies append, so that is the
 * hop closest to us.
 */
export function clientIp(req: Request, trustedHeader = "x-forwarded-for"): string {
  const raw = req.headers.get(trustedHeader);
  if (!raw) return "unknown";
  const parts = raw
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.at(-1)?.slice(0, 64) ?? "unknown";
}
