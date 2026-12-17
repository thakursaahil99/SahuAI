import type { AgentFile, AgentStepTool, AgentToolName, ChatSource } from "@sahu/shared";
import type { LLMToolSpec } from "@/lib/llm/types";
import { CalcError, evaluate, formatResult } from "./calculator";
import type { PythonRunResult } from "./python";

/**
 * Agent-mode tools (build prompt §14.2), all self-hosted. Each tool's outside world comes in
 * through `AgentToolDeps`, so the route wires the real search / documents / memory and tests
 * pass fakes. A tool whose dependency is missing (e.g. web search turned off) isn't offered.
 *
 * Results go back to the model as plain text, kept short: the context window is small
 * (OLLAMA_NUM_CTX=4096 on a 4 GB GPU), and every step is replayed in later model calls.
 */

export interface AgentToolDeps {
  now: () => Date;
  timeZone: string;
  webSearch?: (query: string, signal: AbortSignal) => Promise<{ title: string; url: string; snippet: string }[]>;
  /** Fetch + extract one public page (private IPs are blocked by the fetcher). Null = couldn't read it. */
  readUrl?: (url: string, signal: AbortSignal) => Promise<{ title: string; text: string } | null>;
  /** Best passages from the user's own ready documents. */
  searchDocs?: (query: string, signal: AbortSignal) => Promise<{ filename: string; page: number | null; text: string }[]>;
  remember?: (fact: string) => Promise<"added" | "duplicate" | "full" | "empty">;
  recall?: () => Promise<string[]>;
  /** 🐍 Sandboxed Python (Pyodide); the user's files are mounted at /data. */
  runPython?: (code: string, signal: AbortSignal) => Promise<PythonRunResult>;
  /** Names of the files run_python sees in /data (for the tool description). */
  pythonFileNames?: string[];
}

export interface ToolOutcome {
  ok: boolean;
  /** Sent back to the model. */
  result: string;
  /** Shown to the user in the step list ("Searched: gold price today"). */
  label: string;
  files?: AgentFile[];
  /** Web pages the answer may cite (become the message's sources). */
  sources?: Omit<ChatSource, "n">[];
}

export interface AgentTool {
  name: AgentStepTool;
  spec: LLMToolSpec;
  /** Longer than the default 30 s (first Python run downloads packages). */
  timeoutMs?: number;
  run(args: Record<string, unknown>, deps: AgentToolDeps, signal: AbortSignal): Promise<ToolOutcome>;
}

/** Max characters of one tool result given back to the model. */
export const RESULT_CHARS = 1800;

export function clip(text: string, max = RESULT_CHARS): string {
  const t = text.replace(/\s+\n/g, "\n").replace(/[ \t]{2,}/g, " ").trim();
  return t.length > max ? `${t.slice(0, max)}… [cut]` : t;
}

function str(args: Record<string, unknown>, key: string, max = 500): string {
  const v = args[key];
  return typeof v === "string" ? v.trim().slice(0, max) : typeof v === "number" ? String(v) : "";
}

function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

const SAFE_NAME = /[^\w.\- ]+/g;
const FILE_TYPES = { md: "text/markdown", csv: "text/csv", txt: "text/plain" } as const;
const MAX_FILE_CHARS = 100_000;

const TOOLS: AgentTool[] = [
  {
    name: "web_search",
    spec: {
      name: "web_search",
      description: "Search the web for current information. Returns titles, links and snippets.",
      parameters: {
        type: "object",
        properties: { query: { type: "string", description: "Search words, in the language most pages use" } },
        required: ["query"],
      },
    },
    async run(args, deps, signal) {
      const query = str(args, "query", 200);
      if (!query) return { ok: false, result: "Error: query is empty.", label: "Search (no query)" };
      const hits = (await deps.webSearch!(query, signal)).slice(0, 5);
      if (!hits.length) return { ok: true, result: "No results.", label: `Searched: ${query} (no results)` };
      return {
        ok: true,
        label: `Searched: ${query}`,
        result: clip(hits.map((h, i) => `[#${i + 1}] ${h.title}\n${h.url}\n${h.snippet}`).join("\n\n")),
        sources: hits.map((h) => ({ title: h.title, url: h.url, domain: domainOf(h.url) })),
      };
    },
  },
  {
    name: "read_url",
    spec: {
      name: "read_url",
      description: "Read the main text of one public web page (e.g. a search result) to get details.",
      parameters: {
        type: "object",
        properties: { url: { type: "string", description: "Full http(s) URL" } },
        required: ["url"],
      },
    },
    async run(args, deps, signal) {
      const url = str(args, "url", 2000);
      if (!/^https?:\/\//i.test(url)) return { ok: false, result: "Error: give a full http(s) URL.", label: "Read a page (bad link)" };
      const page = await deps.readUrl!(url, signal);
      const domain = domainOf(url);
      if (!page?.text.trim()) return { ok: false, result: "Could not read this page.", label: `Couldn't read ${domain}` };
      return {
        ok: true,
        label: `Read ${domain}`,
        result: clip(`[#1] ${page.title}\n\n${page.text}`, 2500),
        sources: [{ title: page.title || domain, url, domain }],
      };
    },
  },
  {
    name: "calculator",
    spec: {
      name: "calculator",
      description:
        "Evaluate a maths expression exactly. Supports + - * / % (remainder) ^, parentheses, n!, pi, e, sqrt, cbrt, abs, round(x, digits), floor, ceil, sin, cos, tan, log (base 10), ln, log2, exp, min, max, pow. Write percentages as decimals (18% of 500 = 0.18*500).",
      parameters: {
        type: "object",
        properties: { expression: { type: "string" } },
        required: ["expression"],
      },
    },
    async run(args) {
      const expression = str(args, "expression", 300);
      try {
        const value = formatResult(evaluate(expression));
        return { ok: true, result: `${expression} = ${value}`, label: `Calculated: ${expression} = ${value}` };
      } catch (err) {
        const msg = err instanceof CalcError ? err.message : "could not evaluate";
        return { ok: false, result: `Error: ${msg}.`, label: `Calculation failed: ${expression}` };
      }
    },
  },
  {
    name: "datetime",
    spec: {
      name: "datetime",
      description: "Current date, time and weekday in the user's time zone (or another IANA time zone like Europe/London).",
      parameters: {
        type: "object",
        properties: { timezone: { type: "string", description: "Optional IANA time zone" } },
      },
    },
    async run(args, deps) {
      let timeZone = str(args, "timezone", 60) || deps.timeZone;
      try {
        new Intl.DateTimeFormat("en-IN", { timeZone }).format(0);
      } catch {
        timeZone = deps.timeZone;
      }
      const text = new Intl.DateTimeFormat("en-IN", {
        dateStyle: "full",
        timeStyle: "short",
        timeZone,
      }).format(deps.now());
      return { ok: true, result: `${text} (${timeZone})`, label: `Checked the time (${timeZone})` };
    },
  },
  {
    name: "search_my_docs",
    spec: {
      name: "search_my_docs",
      description: "Search the user's own uploaded documents. Cite results as [Doc: filename, p.N].",
      parameters: {
        type: "object",
        properties: { query: { type: "string" } },
        required: ["query"],
      },
    },
    async run(args, deps, signal) {
      const query = str(args, "query", 300);
      const hits = (await deps.searchDocs!(query, signal)).slice(0, 4);
      if (!hits.length) return { ok: true, result: "Nothing found in the user's documents.", label: `Searched your documents: ${query} (nothing found)` };
      const per = Math.floor(RESULT_CHARS / hits.length);
      return {
        ok: true,
        label: `Searched your documents: ${query}`,
        result: hits
          .map((h) => `[Doc: ${h.filename}${h.page ? `, p.${h.page}` : ""}]\n${clip(h.text, per)}`)
          .join("\n\n"),
      };
    },
  },
  {
    name: "remember",
    spec: {
      name: "remember",
      description: "Save a short fact about the user for future chats — only when the user asks you to remember it.",
      parameters: {
        type: "object",
        properties: { fact: { type: "string" } },
        required: ["fact"],
      },
    },
    async run(args, deps) {
      const fact = str(args, "fact", 300);
      const status = await deps.remember!(fact);
      const result =
        status === "added"
          ? "Saved."
          : status === "duplicate"
            ? "Already saved."
            : status === "full"
              ? "Memory is full; the user can delete old items in Settings."
              : "Nothing to save.";
      return { ok: status === "added" || status === "duplicate", result, label: status === "added" ? "Saved to memory" : `Memory: ${result}` };
    },
  },
  {
    name: "recall",
    spec: {
      name: "recall",
      description: "List the facts the user asked you to remember.",
      parameters: { type: "object", properties: {} },
    },
    async run(_args, deps) {
      const items = await deps.recall!();
      return {
        ok: true,
        label: `Checked memory (${items.length})`,
        result: items.length ? clip(items.map((m) => `- ${m}`).join("\n")) : "Nothing saved yet.",
      };
    },
  },
  {
    name: "create_file",
    spec: {
      name: "create_file",
      description: "Create a downloadable .md, .csv or .txt file for the user (tables → csv, notes → md).",
      parameters: {
        type: "object",
        properties: {
          filename: { type: "string", description: "e.g. budget.csv" },
          content: { type: "string" },
        },
        required: ["filename", "content"],
      },
    },
    async run(args) {
      const raw = str(args, "filename", 80).replace(SAFE_NAME, "").trim() || "sahu-file.txt";
      const ext = (/\.(md|csv|txt)$/i.exec(raw)?.[1]?.toLowerCase() ?? "txt") as keyof typeof FILE_TYPES;
      const name = /\.(md|csv|txt)$/i.test(raw) ? raw : `${raw}.${ext}`;
      const content = typeof args.content === "string" ? args.content.slice(0, MAX_FILE_CHARS) : "";
      if (!content.trim()) return { ok: false, result: "Error: content is empty.", label: "Create a file (empty)" };
      return {
        ok: true,
        result: `Created ${name} (${content.length} characters). The user sees a download button; don't repeat the whole content.`,
        label: `Created ${name}`,
        files: [{ name, mime: FILE_TYPES[ext], content }],
      };
    },
  },
];

const OUT_MIME: Record<string, string> = {
  csv: "text/csv",
  md: "text/markdown",
  json: "application/json",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  pdf: "application/pdf",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  zip: "application/zip",
};

function mimeOf(name: string, encoding?: "base64"): string {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
  return OUT_MIME[ext] ?? (encoding ? "application/octet-stream" : "text/plain");
}

const RUN_PYTHON: AgentTool = {
  name: "run_python",
  timeoutMs: 180_000,
  spec: {
    name: "run_python",
    description:
      "Run Python 3 code in a sandbox (no internet, ~10 s limit). numpy, pandas and matplotlib work. print() what you need to see; the last expression's value is returned too. matplotlib charts are shown to the user automatically. Save files for the user in /out/.",
    parameters: {
      type: "object",
      properties: { code: { type: "string", description: "Complete Python code" } },
      required: ["code"],
    },
  },
  async run(args, deps, signal) {
    const code = typeof args.code === "string" ? args.code.slice(0, 20_000) : "";
    if (!code.trim()) return { ok: false, result: "Error: code is empty.", label: "Run Python (no code)" };
    const r = await deps.runPython!(code, signal);
    const files: AgentFile[] = [
      ...r.images.map((b64, i) => ({ name: `chart-${i + 1}.png`, mime: "image/png", content: b64, encoding: "base64" as const, inline: true })),
      ...r.files.map((f) => ({ name: f.name, mime: mimeOf(f.name, f.encoding), content: f.content, ...(f.encoding && { encoding: f.encoding }) })),
    ];
    const parts = [
      r.stdout.trim() && `Output:\n${r.stdout.trim()}`,
      r.value && `Value: ${r.value}`,
      r.error && `Error:\n${r.error}`,
      r.images.length > 0 && `${r.images.length} chart(s) shown to the user.`,
      r.files.length > 0 && `Files for the user: ${r.files.map((f) => f.name).join(", ")}.`,
    ].filter(Boolean);
    const made = [r.images.length && `${r.images.length} chart${r.images.length > 1 ? "s" : ""}`, r.files.length && `${r.files.length} file${r.files.length > 1 ? "s" : ""}`]
      .filter(Boolean)
      .join(", ");
    return {
      ok: r.ok,
      result: clip(parts.join("\n\n") || "Ran without output."),
      label: r.ok ? `Ran Python${made ? ` → ${made}` : ""}` : `Python failed: ${(r.error ?? "").split("\n").at(-1)?.slice(0, 80) ?? ""}`,
      ...(files.length > 0 && { files }),
    };
  },
};

/** Tools that can work with these deps (no search configured → no web_search, …). */
export function availableTools(deps: AgentToolDeps): AgentTool[] {
  const need: Partial<Record<AgentToolName, unknown>> = {
    web_search: deps.webSearch,
    read_url: deps.readUrl,
    search_my_docs: deps.searchDocs,
    remember: deps.remember,
    recall: deps.recall,
  };
  const tools = TOOLS.filter((t) => !(t.name in need) || need[t.name as AgentToolName] !== undefined);
  if (deps.runPython) {
    const names = deps.pythonFileNames ?? [];
    tools.push({
      ...RUN_PYTHON,
      spec: {
        ...RUN_PYTHON.spec,
        description:
          RUN_PYTHON.spec.description +
          (names.length ? ` The user's files are in /data: ${names.map((n) => `/data/${n}`).join(", ")}.` : " The user has no files attached."),
      },
    });
  }
  return tools;
}

