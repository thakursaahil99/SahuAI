import "server-only";
import { getEnv, trimUrl } from "@/lib/env";
import { createOllamaEmbedder, type EmbeddingProvider } from "@/lib/llm/embeddings";
import { slowFetch } from "@/lib/llm/slow-fetch";
import { searchDuckDuckGo } from "./duckduckgo";
import { extractReadable } from "./extract";
import type { PageText, WebSearchDeps } from "./pipeline";
import { resolveSearchProvider, type SearchProvider } from "./provider";
import { RobotsCache } from "./robots";
import { decodeBody, safeFetch } from "./safe-fetch";

/**
 * Wires the search pipeline to the real world: our SearXNG (or DuckDuckGo), the SSRF-safe
 * fetcher, robots.txt, Readability, and Ollama embeddings.
 */

const MAX_PAGE_BYTES = 2 * 1024 * 1024; // §12: 2 MB per page
const READABLE = /^(text\/html|application\/xhtml\+xml|text\/plain)/;

const g = globalThis as unknown as { __sahuRobots?: RobotsCache; __sahuEmbedder?: EmbeddingProvider };

export function getSearchProvider(): SearchProvider | null {
  const env = getEnv();
  return resolveSearchProvider(env.SEARCH_PROVIDER, env.SEARXNG_URL ? trimUrl(env.SEARXNG_URL) : undefined);
}

export function isSearchConfigured(): boolean {
  return getSearchProvider() !== null;
}

function robots(): RobotsCache {
  const env = getEnv();
  g.__sahuRobots ??= new RobotsCache(async (url) => {
    const res = await safeFetch(url, {
      userAgent: env.SEARCH_USER_AGENT,
      timeoutMs: 3000,
      maxBytes: 512 * 1024,
      accept: "text/plain,*/*;q=0.1",
    });
    return { status: res.status, text: res.body.toString("utf8") };
  });
  return g.__sahuRobots;
}

export function getEmbedder(): EmbeddingProvider {
  const env = getEnv();
  g.__sahuEmbedder ??= createOllamaEmbedder({
    baseUrl: trimUrl(env.OLLAMA_URL),
    model: env.OLLAMA_EMBED_MODEL,
    keepAlive: env.OLLAMA_KEEP_ALIVE,
    fetch: slowFetch,
    cpuOnly: env.OLLAMA_EMBED_ON_CPU,
  });
  return g.__sahuEmbedder;
}

export async function readPage(url: string, signal: AbortSignal): Promise<PageText | null> {
  const env = getEnv();
  if (!(await robots().allowed(url))) return null;
  const res = await safeFetch(url, {
    userAgent: env.SEARCH_USER_AGENT,
    timeoutMs: env.SEARCH_PAGE_TIMEOUT_MS,
    maxBytes: MAX_PAGE_BYTES,
    signal,
  });
  if (res.status !== 200 || !READABLE.test(res.contentType)) return null;
  const text = decodeBody(res.body, res.contentType);
  if (res.contentType.startsWith("text/plain")) return { title: new URL(res.url).hostname, text: text.slice(0, 60_000) };
  return extractReadable(text, res.url);
}

export function getWebSearchDeps(): WebSearchDeps | null {
  const env = getEnv();
  const provider = getSearchProvider();
  if (!provider) return null;
  return {
    ...(provider.kind === "searxng"
      ? { searxngUrl: provider.url }
      : {
          search: (query, { limit, signal }) =>
            searchDuckDuckGo(query, { limit, signal, region: env.SEARCH_REGION, timeoutMs: 8000 }),
        }),
    readPage,
    embedder: getEmbedder(),
    limits: { results: env.SEARCH_RESULTS, pages: env.SEARCH_PAGES, passages: env.SEARCH_PASSAGES },
    logError: (err) => console.warn("[search]", err instanceof Error ? err.message : err),
  };
}
