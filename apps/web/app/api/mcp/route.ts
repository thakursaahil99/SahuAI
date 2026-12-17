import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db/client";
import { toolCalls } from "@/lib/db/schema";
import { getEnv } from "@/lib/env";
import { handleMcpMessage } from "@/lib/mcp/server";
import { userForToken } from "@/lib/mcp/tokens";
import { addMemory, listMemories } from "@/lib/memory/repo";
import { listDocuments } from "@/lib/rag/repo";
import { retrievePassages } from "@/lib/rag/retrieve";
import { getEmbedder, getWebSearchDeps } from "@/lib/search";
import { searchWeb } from "@/lib/search/searxng";
import { and, count, eq, gte, ne } from "drizzle-orm";
import { IMAGE_GEN_TOOL } from "@/lib/imagegen";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const rpcError = (status: number, message: string) =>
  NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32001, message } }, { status, headers: status === 401 ? { "WWW-Authenticate": 'Bearer realm="sahu-ai"' } : undefined });

/**
 * POST /api/mcp — Sahu AI as an MCP server (Streamable HTTP, stateless, JSON responses).
 * Auth: `Authorization: Bearer sahu_…` (Settings → MCP access tokens). Calls count toward the
 * same daily tool limit as agent mode.
 */
export async function POST(req: NextRequest) {
  const auth = req.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const db = getDb();
  const user = token ? await userForToken(db, token) : null;
  if (!user) return rpcError(401, "Missing or invalid token. Make one in Sahu AI → Settings → MCP access tokens.");

  let msg: unknown;
  try {
    msg = await req.json();
  } catch {
    return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 });
  }
  if (Array.isArray(msg)) return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Batches are not supported" } }, { status: 400 });

  const env = getEnv();
  const isCall = (msg as { method?: string }).method === "tools/call";
  if (isCall && user.role !== "admin") {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [row] = await db
      .select({ n: count() })
      .from(toolCalls)
      .where(and(eq(toolCalls.userId, user.id), gte(toolCalls.createdAt, since), ne(toolCalls.tool, IMAGE_GEN_TOOL)));
    if ((row?.n ?? 0) >= env.AGENT_TOOL_CALLS_PER_DAY) return rpcError(429, "Daily tool limit reached — try again tomorrow.");
  }

  const web = getWebSearchDeps();
  const started = Date.now();
  const result = await handleMcpMessage(
    msg as Parameters<typeof handleMcpMessage>[0],
    {
      ...(web && {
        webSearch: async (query, signal) => {
          const hits = web.search ? await web.search(query, { limit: 5, signal }) : await searchWeb(query, { baseUrl: web.searxngUrl!, limit: 5, signal });
          return hits.map((h, i) => `${i + 1}. ${h.title}\n${h.url}\n${h.snippet}`).join("\n\n") || "No results.";
        },
      }),
      searchDocs: async (query, signal) => {
        const ids = (await listDocuments(db, user.id)).filter((d) => d.status === "ready").map((d) => d.id);
        if (!ids.length) return "No ready documents.";
        const passages = await retrievePassages(db, getEmbedder(), user.id, ids, query, { topK: 4 }, signal);
        return passages.map((p) => `[${p.filename}${p.page ? `, p.${p.page}` : ""}]\n${p.content}`).join("\n\n") || "Nothing relevant found.";
      },
      recall: async () => (await listMemories(db, user.id)).map((m) => m.content),
      remember: async (fact) => {
        const r = await addMemory(db, user.id, fact);
        return r.status === "added" ? "Saved." : r.status === "duplicate" ? "Already saved." : r.status === "full" ? "Memory is full." : "Nothing to save.";
      },
    },
    AbortSignal.any([req.signal, AbortSignal.timeout(60_000)]),
  );
  if (isCall) {
    const name = String(((msg as { params?: { name?: unknown } }).params?.name ?? "unknown")).slice(0, 40);
    void db
      .insert(toolCalls)
      .values({ userId: user.id, tool: `mcp_server:${name}`, ok: !(result?.error || (result?.result as { isError?: boolean } | undefined)?.isError), durationMs: Date.now() - started })
      .catch(() => undefined);
  }
  if (!result) return new NextResponse(null, { status: 202 });
  return NextResponse.json(result);
}

export function GET() {
  return new NextResponse("This MCP server doesn't open an SSE stream; POST JSON-RPC instead.", { status: 405, headers: { Allow: "POST" } });
}
