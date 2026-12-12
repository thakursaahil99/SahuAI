import { describe, expect, it } from "vitest";
import { decodeEntities, parseDuckDuckGoHtml, resolveResultUrl, searchDuckDuckGo } from "./duckduckgo";
import { resolveSearchProvider } from "./provider";
import { SearchError } from "./searxng";

const block = (href: string, title: string, snippet: string, extra = "") => `
  <div class="result results_links results_links_deep web-result ${extra}">
    <div class="links_main links_deep result__body">
      <h2 class="result__title"><a rel="nofollow" class="result__a" href="${href}">${title}</a></h2>
      <a class="result__snippet" href="${href}">${snippet}</a>
    </div>
  </div>`;

const PAGE = `<html><body><div id="links">
  ${block("https://duckduckgo.com/y.js?ad_provider=x&u3=1", "Sponsored chai", "Buy now", "result--ad")}
  ${block("https://www.vegrecipesofindia.com/masala-chai/", "Masala Chai - Dassana&#x27;s Veg Recipes", "Brew black tea with <b>cardamom</b> &amp; ginger.")}
  ${block("//duckduckgo.com/l/?uddg=https%3A%2F%2Fen.wikipedia.org%2Fwiki%2FMasala_chai&amp;rut=abc", "Masala chai - Wikipedia", "Masala chai is a spiced tea.")}
  ${block("https://vegrecipesofindia.com/masala-chai/?utm_source=ddg", "Duplicate", "same page again")}
  ${block("javascript:alert(1)", "Bad link", "nope")}
</div></body></html>`;

describe("DuckDuckGo HTML search", () => {
  it("parses organic results, skips ads/duplicates/bad links, decodes text", () => {
    const hits = parseDuckDuckGoHtml(PAGE, 8);
    expect(hits.map((h) => h.url)).toEqual([
      "https://www.vegrecipesofindia.com/masala-chai/",
      "https://en.wikipedia.org/wiki/Masala_chai",
    ]);
    expect(hits[0]).toMatchObject({
      title: "Masala Chai - Dassana's Veg Recipes",
      snippet: "Brew black tea with cardamom & ginger.",
      engine: "duckduckgo",
    });
  });

  it("respects the limit", () => {
    expect(parseDuckDuckGoHtml(PAGE, 1)).toHaveLength(1);
  });

  it("resolves redirect links and rejects non-http targets", () => {
    expect(resolveResultUrl("//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa")).toBe("https://example.com/a");
    expect(resolveResultUrl("//duckduckgo.com/l/?uddg=javascript%3Aalert(1)")).toBeNull();
    expect(resolveResultUrl("https://duckduckgo.com/y.js?ad=1")).toBeNull();
    expect(resolveResultUrl("ftp://example.com/x")).toBeNull();
  });

  it("decodes numeric and named entities", () => {
    expect(decodeEntities("a &amp; b &#x27;c&#39; &lt;d&gt; &unknown;")).toBe("a & b 'c' <d> &unknown;");
  });

  it("posts the query and returns hits", async () => {
    let sent: { url: string; body: string } | undefined;
    const fakeFetch = (async (url: string, init: RequestInit) => {
      sent = { url, body: String(init.body) };
      return new Response(PAGE, { status: 200, headers: { "content-type": "text/html" } });
    }) as unknown as typeof fetch;
    const hits = await searchDuckDuckGo("masala chai", { limit: 5, fetch: fakeFetch });
    expect(sent?.url).toBe("https://html.duckduckgo.com/html/");
    expect(sent?.body).toContain("q=masala+chai");
    expect(sent?.body).toContain("kl=in-en");
    expect(hits).toHaveLength(2);
  });

  it("turns DuckDuckGo's bot check into a SearchError", async () => {
    const blocked = (async () => new Response("<div class='anomaly-modal'></div>", { status: 202 })) as unknown as typeof fetch;
    await expect(searchDuckDuckGo("x", { limit: 5, fetch: blocked })).rejects.toBeInstanceOf(SearchError);
    const challenge = (async () => new Response('<div class="anomaly-modal__title">', { status: 200 })) as unknown as typeof fetch;
    await expect(searchDuckDuckGo("x", { limit: 5, fetch: challenge })).rejects.toThrow(/rate-limiting/);
  });
});

describe("resolveSearchProvider", () => {
  it("auto uses SearXNG only when its URL is set", () => {
    expect(resolveSearchProvider("auto", "http://searxng:8080")).toEqual({ kind: "searxng", url: "http://searxng:8080" });
    expect(resolveSearchProvider("auto", undefined)).toBeNull();
  });
  it("duckduckgo and off are explicit", () => {
    expect(resolveSearchProvider("duckduckgo", "http://searxng:8080")).toEqual({ kind: "duckduckgo" });
    expect(resolveSearchProvider("off", "http://searxng:8080")).toBeNull();
    expect(resolveSearchProvider("searxng", undefined)).toBeNull();
  });
});
