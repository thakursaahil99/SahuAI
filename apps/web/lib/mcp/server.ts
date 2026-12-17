import { MCP_PROTOCOL_VERSION } from "./client";

/**
 * Sahu as an MCP server (build prompt §14.9, Phase 17): a stateless Streamable-HTTP JSON-RPC
 * handler. Other apps (with a personal token) can use Sahu's web search, the user's documents
 * (RAG) and the user's memory. Pure: the tools are passed in, so it is tested without a server.
 */

export interface SahuMcpTools {
  webSearch?: (query: string, signal: AbortSignal) => Promise<string>;
  searchDocs: (query: string, signal: AbortSignal) => Promise<string>;
  recall: () => Promise<string[]>;
  remember: (fact: string) => Promise<string>;
}

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: unknown; params?: unknown };
type RpcResult = { jsonrpc: "2.0"; id: string | number | null; result?: unknown; error?: { code: number; message: string } };

const SUPPORTED = ["2025-06-18", "2025-03-26", "2024-11-05"];

export function toolList(tools: SahuMcpTools) {
  const list = [
    ...(tools.webSearch
      ? [
          {
            name: "web_search",
            title: "Web search",
            description: "Search the web (DuckDuckGo/SearXNG via Sahu AI). Returns titles, links and snippets.",
            inputSchema: { type: "object", properties: { query: { type: "string", description: "What to search for" } }, required: ["query"] },
          },
        ]
      : []),
    {
      name: "search_my_docs",
      title: "Search my documents",
      description: "Search the token owner's uploaded documents in Sahu AI (PDF, DOCX, TXT, MD, CSV). Returns the best passages with file names.",
      inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    },
    {
      name: "recall_memories",
      title: "Saved facts",
      description: "List the facts the token owner asked Sahu AI to remember.",
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "remember",
      title: "Remember a fact",
      description: "Save a short fact to the token owner's Sahu AI memory (passwords and ID numbers are masked).",
      inputSchema: { type: "object", properties: { fact: { type: "string", maxLength: 300 } }, required: ["fact"] },
    },
  ];
  return list;
}

const text = (t: string, isError = false) => ({ content: [{ type: "text", text: t }], isError });

export async function handleMcpMessage(msg: Rpc, tools: SahuMcpTools, signal: AbortSignal): Promise<RpcResult | null> {
  const id = msg.id ?? null;
  const ok = (result: unknown): RpcResult => ({ jsonrpc: "2.0", id, result });
  const fail = (code: number, message: string): RpcResult => ({ jsonrpc: "2.0", id, error: { code, message } });
  if (msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return fail(-32600, "Invalid request");
  const isNotification = msg.id === undefined;
  const params = (msg.params ?? {}) as Record<string, unknown>;

  switch (msg.method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : MCP_PROTOCOL_VERSION;
      return ok({
        protocolVersion: SUPPORTED.includes(asked) ? asked : MCP_PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "sahu-ai", title: "Sahu AI", version: "1.0.0" },
        instructions: "Sahu AI tools: web search, the user's own documents, and the user's saved memory.",
      });
    }
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: toolList(tools) });
    case "tools/call": {
      const name = params.name;
      const args = (params.arguments ?? {}) as Record<string, unknown>;
      const str = (k: string, max = 500) => (typeof args[k] === "string" ? (args[k] as string).trim().slice(0, max) : "");
      try {
        switch (name) {
          case "web_search":
            if (!tools.webSearch) return ok(text("Web search is turned off on this Sahu AI server.", true));
            if (!str("query")) return ok(text("query is required", true));
            return ok(text(await tools.webSearch(str("query"), signal)));
          case "search_my_docs":
            if (!str("query")) return ok(text("query is required", true));
            return ok(text(await tools.searchDocs(str("query"), signal)));
          case "recall_memories": {
            const facts = await tools.recall();
            return ok(text(facts.length ? facts.map((f) => `- ${f}`).join("\n") : "No saved facts."));
          }
          case "remember":
            if (!str("fact", 300)) return ok(text("fact is required", true));
            return ok(text(await tools.remember(str("fact", 300))));
          default:
            return fail(-32602, `Unknown tool: ${String(name)}`);
        }
      } catch (err) {
        if (signal.aborted) throw err;
        return ok(text("The tool failed. Try again later.", true));
      }
    }
    default:
      if (isNotification) return null; // notifications/initialized, notifications/cancelled…
      return fail(-32601, `Method not found: ${msg.method}`);
  }
}
