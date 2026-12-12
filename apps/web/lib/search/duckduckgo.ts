import { canonicalUrl, SearchError, type SearchHit } from "./searxng";

/**
 * No-Docker web search: DuckDuckGo's plain-HTML results page (html.duckduckgo.com).
 * No API key and nothing to install. Used when SEARCH_PROVIDER=duckduckgo.
 *
 * Privacy: only the search query is sent to DuckDuckGo — never the chat, the
 * user's name or their documents. SearXNG (self-hosted) remains the preferred
 * option when you can run it; this exists for machines without Docker.
 *
 * It reads an HTML page, not an official API: if DuckDuckGo changes its markup
 * or rate-limits us, searches fail gracefully ("search_unavailable") and the
 * chat answers without web sources.
 */

const ENDPOINT = "https://html.duckduckgo.com/html/";
// A plain browser UA: the HTML endpoint serves a block page to unknown bots.
const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1]?.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const textOf = (html: string) => decodeEntities(html.replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();

/** Result links are either direct or DuckDuckGo redirects (//duckduckgo.com/l/?uddg=<url>). */
export function resolveResultUrl(href: string): string | null {
  const raw = decodeEntities(href);
  try {
    const u = new URL(raw, "https://duckduckgo.com");
    if (u.hostname.endsWith("duckduckgo.com")) {
      const target = u.searchParams.get("uddg");
      if (!target) return null; // ads (/y.js) and internal links
      return /^https?:\/\//i.test(target) ? target : null;
    }
    return /^https?:$/.test(u.protocol) ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Parses the HTML results page. Exported for tests. */
export function parseDuckDuckGoHtml(html: string, limit: number): SearchHit[] {
  const hits: SearchHit[] = [];
  const seen = new Set<string>();
  // Each organic result is a <div class="result results_links …">; ads carry "result--ad".
  const blocks = html.split(/<div class="result results_links/).slice(1);
  for (const block of blocks) {
    if (/^[^>]*result--ad/.test(block)) continue;
    const link = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(block);
    if (!link) continue;
    const url = resolveResultUrl(link[1]!);
    if (!url) continue;
    const key = canonicalUrl(url);
    if (seen.has(key)) continue;
    seen.add(key);
    const snippet = /class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|div|td)>/.exec(block);
    hits.push({
      title: textOf(link[2]!) || new URL(url).hostname,
      url,
      snippet: snippet ? textOf(snippet[1]!) : "",
      engine: "duckduckgo",
    });
    if (hits.length >= limit) break;
  }
  return hits;
}

export async function searchDuckDuckGo(
  query: string,
  opts: { limit: number; region?: string; signal?: AbortSignal; fetch?: typeof fetch; timeoutMs?: number },
): Promise<SearchHit[]> {
  const f = opts.fetch ?? fetch;
  const signal = AbortSignal.any([...(opts.signal ? [opts.signal] : []), AbortSignal.timeout(opts.timeoutMs ?? 8000)]);
  const body = new URLSearchParams({ q: query, kl: opts.region ?? "in-en", kp: "1" }); // kp=1: safe search on

  let res: Response;
  try {
    res = await f(ENDPOINT, {
      method: "POST",
      body,
      signal,
      cache: "no-store",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "user-agent": BROWSER_UA,
        accept: "text/html",
        "accept-language": "en-IN,en;q=0.9,hi;q=0.8",
      },
    });
  } catch (err) {
    if (opts.signal?.aborted) throw err;
    throw new SearchError(`DuckDuckGo unreachable: ${err instanceof Error ? err.message : String(err)}`);
  }
  // 202 + "anomaly" page = DuckDuckGo thinks we're a bot (too many searches too fast).
  if (res.status === 202 || res.status === 429 || res.status === 403) {
    throw new SearchError(`DuckDuckGo is rate-limiting this server (HTTP ${res.status}) — try again in a few minutes`);
  }
  if (!res.ok) throw new SearchError(`DuckDuckGo HTTP ${res.status}`);
  const html = await res.text();
  if (/anomaly-modal|class="anomaly/.test(html)) {
    throw new SearchError("DuckDuckGo is rate-limiting this server (bot check) — try again in a few minutes");
  }
  return parseDuckDuckGoHtml(html, opts.limit);
}
