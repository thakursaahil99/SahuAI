import { cleanUntrusted } from "@/lib/guard/events";
import type { AgentFile, AgentStep, AgentToolName, ChatSource } from "@sahu/shared";
import { estimateTokens } from "@/lib/llm/context";
import { createThinkFilter } from "@/lib/llm/think-filter";
import type { LLMMessage, LLMProvider, LLMToolCall } from "@/lib/llm/types";
import { clip, type AgentTool, type AgentToolDeps, type ToolOutcome } from "./tools";

/**
 * Agent loop (build prompt §14.2): model → tool calls → results → model …, until the model
 * answers without asking for a tool. Max 8 tool steps and a time budget (AGENT_BUDGET_SECONDS);
 * when either runs out the model gets one last call without tools and must answer with what it has.
 *
 * Each model call takes its own generation slot (`acquire`), so slow tool I/O (fetching a
 * page) never blocks other users' answers.
 */

export interface AgentRunParams {
  provider: LLMProvider;
  model: string;
  /** System + history + user message, already fitted to the context. */
  messages: LLMMessage[];
  tools: AgentTool[];
  deps: AgentToolDeps;
  signal: AbortSignal;
  think: boolean;
  sampling: { temperature: number; topP: number; maxTokens: number };
  /** Context window and room kept for the answer: older tool results are shrunk to fit. */
  numCtx: number;
  reserveForOutput: number;
  /** Takes a generation slot for one model call; returns its release function. */
  acquire: () => Promise<() => void>;
  onToken: (text: string) => void;
  onStep: (step: AgentStep) => void;
  /** Called before each tool call; false = the user's daily tool cap is reached. */
  allowToolCall?: () => Promise<boolean>;
  /** Audit log (tool name, success, duration). */
  onToolCall?: (tool: string, ok: boolean, durationMs: number) => void;
  logError?: (err: unknown) => void;
  maxSteps?: number;
  budgetMs?: number;
  /** Max time for one tool run. */
  toolTimeoutMs?: number;
  clock?: () => number;
}

export interface AgentRunResult {
  tokensIn: number;
  tokensOut: number;
  steps: AgentStep[];
  sources: ChatSource[];
  files: AgentFile[];
  /** Why the loop ended. */
  end: "answered" | "max_steps" | "budget" | "cap";
}

const BUDGET_NOTE = "[Tool budget used up. Do not call tools; answer the user now with what you have.]";
const CAP_NOTE = "[The user's daily tool limit is reached. Do not call tools; answer the user now with what you have.]";

/** Shown while a tool runs. */
export function runningLabel(tool: string, args: Record<string, unknown>): string {
  const s = (k: string) => (typeof args[k] === "string" ? (args[k] as string).slice(0, 80) : "");
  switch (tool) {
    case "web_search":
      return `Searching: ${s("query")}`;
    case "read_url":
      try {
        return `Reading ${new URL(s("url")).hostname.replace(/^www\./, "")}`;
      } catch {
        return "Reading a page";
      }
    case "calculator":
      return `Calculating ${s("expression")}`;
    case "datetime":
      return "Checking the time";
    case "search_my_docs":
      return `Searching your documents: ${s("query")}`;
    case "remember":
      return "Saving to memory";
    case "recall":
      return "Checking memory";
    case "create_file":
      return `Creating ${s("filename") || "a file"}`;
    case "run_python":
      return "Running Python";
    default:
      return `Using ${tool}`;
  }
}

/** Shrinks the oldest tool results until the conversation fits the context window. */
export function compactToolResults(messages: LLMMessage[], maxTokens: number): void {
  const total = () => messages.reduce((n, m) => n + estimateTokens(m.content) + 8, 0);
  for (const m of messages) {
    if (total() <= maxTokens) return;
    if (m.role === "tool" && m.content.length > 300) m.content = clip(m.content, 300);
  }
}

function withTimeout<T>(p: Promise<T>, ms: number, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`tool timed out after ${ms} ms`)), ms);
    const onAbort = () => reject(signal.reason ?? new Error("aborted"));
    signal.addEventListener("abort", onAbort, { once: true });
    p.then(resolve, reject).finally(() => {
      clearTimeout(t);
      signal.removeEventListener("abort", onAbort);
    });
  });
}

export async function runAgent(p: AgentRunParams): Promise<AgentRunResult> {
  const clock = p.clock ?? (() => performance.now());
  const started = clock();
  const maxSteps = p.maxSteps ?? 8;
  const budgetMs = p.budgetMs ?? 180_000;
  const msgs = p.messages.map((m) => ({ ...m }));
  const specs = p.tools.map((t) => t.spec);
  const steps: AgentStep[] = [];
  const sources: ChatSource[] = [];
  const files: AgentFile[] = [];
  let tokensIn = 0;
  let tokensOut = 0;
  let stop: AgentRunResult["end"] | null = null;

  const noteOnLastTool = (note: string) => {
    const last = [...msgs].reverse().find((m) => m.role === "tool");
    if (last && !last.content.endsWith(note)) last.content += `\n\n${note}`;
  };

  for (;;) {
    if (!stop && steps.length >= maxSteps) stop = "max_steps";
    if (!stop && clock() - started > budgetMs) stop = "budget";
    if (stop) noteOnLastTool(stop === "cap" ? CAP_NOTE : BUDGET_NOTE);
    compactToolResults(msgs, p.numCtx - p.reserveForOutput);

    // ── one model call ──
    const release = await p.acquire();
    const calls: LLMToolCall[] = [];
    let content = "";
    try {
      const filter = createThinkFilter();
      const emit = (t: string) => {
        if (!t) return;
        content += t;
        p.onToken(t);
      };
      for await (const chunk of p.provider.chatStream({
        model: p.model,
        messages: msgs,
        think: p.think,
        signal: p.signal,
        ...(stop ? {} : { tools: specs }),
        ...p.sampling,
      })) {
        if (chunk.type === "content") emit(filter.push(chunk.text));
        else if (chunk.type === "tool_calls") calls.push(...chunk.calls);
        else if (chunk.type === "done") {
          tokensIn += chunk.tokensIn;
          tokensOut += chunk.tokensOut;
        }
      }
      emit(filter.flush());
    } finally {
      release();
    }

    if (stop || !calls.length) return { tokensIn, tokensOut, steps, sources, files, end: stop ?? "answered" };

    // ── run the requested tools ──
    msgs.push({ role: "assistant", content, toolCalls: calls });
    for (const call of calls) {
      if (p.signal.aborted) throw p.signal.reason ?? new Error("aborted");
      const tool = p.tools.find((t) => t.name === call.name);
      if (!tool) {
        msgs.push({ role: "tool", toolName: call.name, content: `Error: there is no tool named "${call.name}".` });
        continue;
      }
      // A call the model already asked for still runs when time is up (tools are cheap, the
      // model's thinking was not); the budget only stops new tool rounds. The step cap is hard.
      if (steps.length >= maxSteps) {
        msgs.push({ role: "tool", toolName: call.name, content: "Skipped: tool step limit reached." });
        continue;
      }
      if (p.allowToolCall && !(await p.allowToolCall())) {
        stop = "cap";
        msgs.push({ role: "tool", toolName: call.name, content: "Skipped: daily tool limit reached." });
        continue;
      }

      const step: AgentStep = {
        n: steps.length + 1,
        tool: call.name as AgentToolName,
        label: runningLabel(call.name, call.arguments),
        status: "running",
      };
      steps.push(step);
      p.onStep({ ...step });

      const t0 = clock();
      let outcome: ToolOutcome;
      try {
        outcome = await withTimeout(tool.run(call.arguments, p.deps, p.signal), tool.timeoutMs ?? p.toolTimeoutMs ?? 30_000, p.signal);
      } catch (err) {
        if (p.signal.aborted) throw err;
        p.logError?.(err);
        outcome = { ok: false, result: "Error: the tool failed. Try something else or answer without it.", label: `${step.label} — failed` };
      }
      const durationMs = Math.round(clock() - t0);
      p.onToolCall?.(call.name, outcome.ok, durationMs);

      // Global [n] numbers for web sources across all steps (deduplicated by URL).
      let result = outcome.result;
      outcome.sources?.forEach((s, i) => {
        let existing = sources.find((x) => x.url === s.url);
        if (!existing) {
          existing = { ...s, n: sources.length + 1 };
          sources.push(existing);
        }
        result = result.replaceAll(`[#${i + 1}]`, `[${existing.n}]`);
      });
      // 🛡️ Tool output from outside (pages, files, MCP) must not steer the model.
      if (/^(?:web_search|read_url|search_my_docs|mcp__)/.test(call.name)) result = cleanUntrusted(result, outcome.sources?.[0]?.url ?? call.name);
      if (outcome.files) files.push(...outcome.files);

      Object.assign(step, { status: outcome.ok ? "done" : "failed", label: outcome.label, ...(outcome.files && { files: outcome.files }) });
      p.onStep({ ...step });
      msgs.push({ role: "tool", toolName: call.name, content: result });
    }
  }
}
