/**
 * Client for OUR self-hosted SearXNG (build prompt §1.2: no Google/Bing/… APIs).
 * Uses its JSON API: GET /search?q=…&format=json (enabled in infra/searxng/settings.yml).
 */

export interface SearchHit {
  title: string;
  url: string;
  /** Snippet from the search engine; used when the page itself can't be read. */
  snippet: string;
  engine?: string;
}

export class SearchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SearchError";
  }
}

interface SearxResult {
  title?: string;
  url?: string;
  content?: string;
  engine?: string;
}

/** Strips tracking bits so the same page from two engines counts once. */
export function canonicalUrl(raw: string): string {
  try {
    const u = new URL(raw);
    u.hash = "";
    for (const p of [...u.searchParams.keys()]) {
      if (/^(utm_|fbclid$|gclid$|ref$|ref_src$)/i.test(p)) u.searchParams.delete(p);
    }
    u.hostname = u.hostname.replace(/^www\./, "");
    return u.toString().replace(/\/$/, "");
  } catch {
    return raw;
  }
}

export async function searchWeb(
  query: string,
  opts: { baseUrl: string; limit: number; signal?: AbortSignal; fetch?: typeof fetch; timeoutMs?: number },
): Promise<SearchHit[]> {
  const f = opts.fetch ?? fetch;
  const params = new URLSearchParams({ q: query, format: "json", safesearch: "1" });
  const signal = AbortSignal.any([
    ...(opts.signal ? [opts.signal] : []),
    AbortSignal.timeout(opts.timeoutMs ?? 8000),
  ]);

  let res: Response;
  try {
    res = await f(`${opts.baseUrl}/search?${params}`, { signal, headers: { accept: "application/json" }, cache: "no-store" });
  } catch (err) {
    if (opts.signal?.aborted) throw err;
    throw new SearchError(`SearXNG unreachable: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (res.status === 403) throw new SearchError("SearXNG JSON format disabled (settings.yml → search.formats)");
  if (!res.ok) throw new SearchError(`SearXNG HTTP ${res.status}`);

  const body = (await res.json()) as { results?: SearxResult[] };
  const seen = new Set<string>();
  const hits: SearchHit[] = [];
  for (const r of body.results ?? []) {
    if (!r.url || !/^https?:\/\//i.test(r.url)) continue;
    const key = canonicalUrl(r.url);
    if (seen.has(key)) continue;
    seen.add(key);
    hits.push({
      title: (r.title ?? "").trim() || new URL(r.url).hostname,
      url: r.url,
      snippet: (r.content ?? "").replace(/\s+/g, " ").trim(),
      engine: r.engine,
    });
    if (hits.length >= opts.limit) break;
  }
  return hits;
}
