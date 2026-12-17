import "server-only";
import { and, count, eq, gte, ne } from "drizzle-orm";
import { toolCalls, type User } from "@/lib/db/schema";
import { IMAGE_GEN_TOOL } from "@/lib/imagegen";
import { getMcpAgentTools } from "@/lib/mcp";
import type { Db } from "@/lib/db/types";
import { getEnv } from "@/lib/env";
import { addMemory, listMemories } from "@/lib/memory/repo";
import { listDocuments } from "@/lib/rag/repo";
import { retrievePassages } from "@/lib/rag/retrieve";
import { getEmbedder, readPage } from "@/lib/search";
import type { WebSearchDeps } from "@/lib/search/pipeline";
import { searchWeb } from "@/lib/search/searxng";
import type { RunChatDeps } from "@/lib/chat/run-chat";
import { getFileStore } from "@/lib/rag";
import { locatePyodide, runPython, type PythonFile } from "./python";
import { availableTools, type AgentToolDeps } from "./tools";

/** Files 🐍 run_python can read (as /data/<name>): text-like documents of this chat. */
const PYTHON_READABLE = /\.(csv|txt|md|markdown|json|tsv)$/i;
const MAX_PYTHON_FILE_BYTES = 10 * 1024 * 1024;

/**
 * Wires agent mode to the real world for one request (build prompt §14.2):
 * search + page reading only when web search is on (the fetcher blocks private IPs),
 * the user's own ready documents, their memory, and the per-user daily tool cap
 * counted from the `tool_calls` audit table.
 */
export async function buildAgentDeps(
  db: Db,
  user: User,
  web: WebSearchDeps | null,
  /** Ready documents of this turn (this chat + picked ones). */
  turnDocs: { id: string; filename: string }[] = [],
  /** A custom Sahu Agent's allowed tools (Phase 16); undefined = all available. */
  allowedTools?: string[],
): Promise<NonNullable<RunChatDeps["agent"]>> {
  const env = getEnv();
  const pythonDocs = turnDocs.filter((d) => PYTHON_READABLE.test(d.filename)).slice(0, 10);
  const pythonOn = env.AGENT_PYTHON === "on" && locatePyodide() !== null;

  const readyDocIds = (await listDocuments(db, user.id)).filter((d) => d.status === "ready").map((d) => d.id);

  const toolDeps: AgentToolDeps = {
    now: () => new Date(),
    timeZone: env.APP_TIMEZONE,
    ...(web && {
      webSearch: (query, signal) =>
        web.search
          ? web.search(query, { limit: 5, signal })
          : searchWeb(query, { baseUrl: web.searxngUrl!, limit: 5, signal }),
      readUrl: (url, signal) => readPage(url, signal),
    }),
    ...(readyDocIds.length > 0 && {
      searchDocs: async (query, signal) =>
        (await retrievePassages(db, getEmbedder(), user.id, readyDocIds, query, { topK: 4 }, signal)).map((p) => ({
          filename: p.filename,
          page: p.page,
          text: p.content,
        })),
    }),
    remember: async (fact) => (await addMemory(db, user.id, fact)).status,
    recall: async () => (await listMemories(db, user.id)).map((m) => m.content),
    ...(pythonOn && {
      pythonFileNames: pythonDocs.map((d) => d.filename),
      runPython: async (code, signal) => {
        const store = getFileStore();
        const files: PythonFile[] = [];
        for (const d of pythonDocs) {
          const bytes = await store.read(user.id, d.id).catch(() => null);
          if (bytes && bytes.length <= MAX_PYTHON_FILE_BYTES) files.push({ name: d.filename, bytes });
        }
        return runPython(code, files, signal, {
          runTimeoutMs: env.PYTHON_TIMEOUT_SECONDS * 1000,
          memoryMb: env.PYTHON_MEMORY_MB,
        });
      },
    }),
  };

  const cap = user.role === "admin" ? null : env.AGENT_TOOL_CALLS_PER_DAY;
  return {
    // Built-in tools, plus MCP server tools (Phase 17) in normal agent mode. A custom Sahu Agent gets only its own tools.
    tools: allowedTools
      ? availableTools(toolDeps).filter((t) => allowedTools.includes(t.name))
      : [...availableTools(toolDeps), ...(await getMcpAgentTools(db).catch(() => []))],
    toolDeps,
    maxSteps: env.AGENT_MAX_STEPS,
    budgetMs: env.AGENT_BUDGET_SECONDS * 1000,
    allowToolCall: async () => {
      if (cap === null) return true;
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const [row] = await db
        .select({ n: count() })
        .from(toolCalls)
        .where(and(eq(toolCalls.userId, user.id), gte(toolCalls.createdAt, since), ne(toolCalls.tool, IMAGE_GEN_TOOL)));
      return (row?.n ?? 0) < cap;
    },
    onToolCall: (tool, ok, durationMs) => {
      console.info(`[agent] user=${user.id} tool=${tool} ok=${ok} ${durationMs}ms`);
      void db
        .insert(toolCalls)
        .values({ userId: user.id, tool, ok, durationMs })
        .catch((err: unknown) => console.warn("[agent] tool log failed", err instanceof Error ? err.message : err));
    },
  };
}
