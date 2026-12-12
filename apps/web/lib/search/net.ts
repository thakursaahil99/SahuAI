import { BlockList, isIP } from "node:net";

/**
 * SSRF guard (build prompt §12): our server fetches web pages on behalf of
 * users, so it must never be tricked into calling internal services
 * (Postgres, Ollama, SearXNG, the cloud metadata endpoint, your router…).
 */

const blocked = new BlockList();
// IPv4: "this network", private, CGNAT, loopback, link-local (incl. 169.254.169.254 metadata),
// IETF/test ranges, benchmarking, multicast, reserved, broadcast.
for (const [net, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(net, prefix, "ipv4");
}
// IPv6: unspecified, loopback, unique-local, link-local, site-local (deprecated), multicast, documentation.
for (const [net, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
  ["2001:db8::", 32],
] as const) {
  blocked.addSubnet(net, prefix, "ipv6");
}

/** IPv4 address hidden inside an IPv6 one (::ffff:a.b.c.d, NAT64 64:ff9b::/96, IPv4-compatible ::a.b.c.d). */
function embeddedIpv4(ip: string): string | null {
  const lower = ip.toLowerCase();
  const dotted = /^(?:::ffff:|64:ff9b::|::)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(lower);
  if (dotted) return dotted[1]!;
  const hex = /^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (hex) {
    const hi = parseInt(hex[1]!, 16);
    const lo = parseInt(hex[2]!, 16);
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  return null;
}

/** True for anything that is not a normal public internet address. Unknown formats count as private. */
export function isPrivateAddress(ip: string): boolean {
  const clean = ip.replace(/^\[|\]$/g, "").split("%")[0]!; // strip [..] and IPv6 zone ids
  const family = isIP(clean);
  if (family === 4) return blocked.check(clean, "ipv4");
  if (family === 6) {
    const v4 = embeddedIpv4(clean);
    if (v4) return isIP(v4) !== 4 || blocked.check(v4, "ipv4");
    return blocked.check(clean, "ipv6");
  }
  return true;
}

export class BlockedUrlError extends Error {
  constructor(reason: string) {
    super(`Blocked URL: ${reason}`);
    this.name = "BlockedUrlError";
  }
}

/**
 * Checks a URL before any network activity: http(s) only, standard ports,
 * no credentials, no internal-looking host names, no private IP literals.
 * The resolved IPs are checked again at connect time (see safe-fetch.ts),
 * which also defeats DNS rebinding.
 */
export function assertPublicUrl(raw: string | URL): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BlockedUrlError("invalid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new BlockedUrlError(`protocol ${url.protocol}`);
  if (url.username || url.password) throw new BlockedUrlError("credentials in URL");
  if (url.port && url.port !== "80" && url.port !== "443") throw new BlockedUrlError(`port ${url.port}`);

  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  const ipLiteral = host.replace(/^\[|\]$/g, "");
  if (isIP(ipLiteral)) {
    if (isPrivateAddress(ipLiteral)) throw new BlockedUrlError("private IP");
    return url;
  }
  // Single-label names ("ollama", "postgres", "searxng") are Docker service names / intranet hosts.
  if (!host.includes(".")) throw new BlockedUrlError("single-label host");
  if (/(^|\.)(localhost|local|internal|intranet|lan|home|corp|localdomain|home\.arpa)$/.test(host)) {
    throw new BlockedUrlError("internal host name");
  }
  return url;
}
