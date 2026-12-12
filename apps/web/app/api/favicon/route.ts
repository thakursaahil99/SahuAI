import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/env";
import { jsonError, requireUser } from "@/lib/http/api";
import { assertPublicUrl } from "@/lib/search/net";
import { sniffImageType } from "@/lib/search/image-type";
import { safeFetch } from "@/lib/search/safe-fetch";

export const runtime = "nodejs";

/**
 * GET /api/favicon?host=example.com → that site's favicon, fetched by OUR
 * server (build prompt §4.2), so the user's browser never contacts the site
 * (or a third-party favicon service) just to show source cards.
 *
 * Logged-in users only (not an open proxy). The image type is decided from
 * its bytes, never from the remote header, and SVG is refused (it can carry script).
 */

const MAX_BYTES = 100 * 1024;
const TTL_MS = 24 * 60 * 60_000;
const CACHE_MAX = 1000;

type Entry = { at: number; img: { type: string; body: Buffer } | null };
const g = globalThis as unknown as { __sahuFavicons?: Map<string, Entry> };
const cache = (g.__sahuFavicons ??= new Map());

async function load(host: string): Promise<Entry["img"]> {
  try {
    const res = await safeFetch(`https://${host}/favicon.ico`, {
      userAgent: getEnv().SEARCH_USER_AGENT,
      timeoutMs: 3000,
      maxBytes: MAX_BYTES,
      accept: "image/avif,image/webp,image/png,image/x-icon,image/*;q=0.8",
    });
    if (res.status !== 200) return null;
    const type = sniffImageType(res.body);
    return type ? { type, body: res.body } : null;
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;

  const host = (req.nextUrl.searchParams.get("host") ?? "").trim().toLowerCase();
  try {
    if (!/^[a-z0-9.-]{1,253}$/.test(host)) throw new Error("bad host");
    assertPublicUrl(`https://${host}/`);
  } catch {
    return jsonError(400, "Invalid host");
  }

  let entry = cache.get(host);
  if (!entry || Date.now() - entry.at > TTL_MS) {
    entry = { at: Date.now(), img: await load(host) };
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
    cache.set(host, entry);
  }

  if (!entry.img) {
    return new NextResponse(null, { status: 404, headers: { "Cache-Control": "private, max-age=3600" } });
  }
  return new NextResponse(new Uint8Array(entry.img.body), {
    headers: {
      "Content-Type": entry.img.type,
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}
