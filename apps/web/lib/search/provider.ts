/**
 * Which web-search backend to use (pure, so health checks and tests can share it).
 *
 *   SEARCH_PROVIDER=auto        (default) SearXNG when SEARXNG_URL is set, otherwise off
 *   SEARCH_PROVIDER=searxng     our self-hosted SearXNG (needs SEARXNG_URL; Docker or Python)
 *   SEARCH_PROVIDER=duckduckgo  no Docker, no key: DuckDuckGo's HTML results (only the query leaves the server)
 *   SEARCH_PROVIDER=off         web search disabled
 */
export type SearchProviderSetting = "auto" | "searxng" | "duckduckgo" | "off";
export type SearchProvider = { kind: "searxng"; url: string } | { kind: "duckduckgo" };

export function resolveSearchProvider(setting: SearchProviderSetting, searxngUrl: string | undefined): SearchProvider | null {
  if (setting === "off") return null;
  if (setting === "duckduckgo") return { kind: "duckduckgo" };
  return searxngUrl ? { kind: "searxng", url: searxngUrl } : null;
}
