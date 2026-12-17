import { describe, expect, it } from "vitest";
import { createSseParser, toChatEvent, type AgentStep, type ChatEvent } from "@sahu/shared";
import { createChatStream, type ChatResult } from "@/lib/chat/run-chat";
import { toOllamaMessages } from "@/lib/llm/ollama";
import { GenerationQueue } from "@/lib/llm/queue";
import { routeModel } from "@/lib/llm/router";
import { AGENT_PROMPT, buildSystemPrompt } from "@/lib/llm/system-prompt";
import type { LLMChatParams, LLMProvider, LLMStreamChunk } from "@/lib/llm/types";
import { CalcError, evaluate, formatResult } from "./calculator";
import { compactToolResults, runAgent, runningLabel, type AgentRunParams } from "./loop";
import { availableTools, clip, type AgentToolDeps } from "./tools";

// ───────────────────────── calculator ─────────────────────────

describe("calculator", () => {
  it("follows operator precedence and associativity", () => {
    expect(evaluate("1234*5678 + 99")).toBe(7006751);
    expect(evaluate("2 + 3 * 4")).toBe(14);
    expect(evaluate("(2 + 3) * 4")).toBe(20);
    expect(evaluate("2^3^2")).toBe(512);
    expect(evaluate("2**10")).toBe(1024);
    expect(evaluate("-3^2")).toBe(-9);
    expect(evaluate("10 % 4")).toBe(2);
    expect(evaluate("5!")).toBe(120);
    expect(evaluate("0.18 * 500")).toBeCloseTo(90);
    expect(evaluate("1.5e3 / 3")).toBe(500);
    expect(evaluate("12 × 3 ÷ 4")).toBe(9);
  });

  it("knows functions and constants", () => {
    expect(evaluate("sqrt(144) + abs(-2)")).toBe(14);
    expect(evaluate("round(pi, 2)")).toBe(3.14);
    expect(evaluate("log(1000)")).toBeCloseTo(3);
    expect(evaluate("log(8, 2)")).toBeCloseTo(3);
    expect(evaluate("ln(e)")).toBe(1);
    expect(evaluate("max(3, 9, 4) - min(3, 9, 4)")).toBe(6);
    expect(evaluate("POW(2, 8)")).toBe(256);
  });

  it("rejects anything that isn't maths, without eval", () => {
    for (const bad of ["", "process.exit()", "constructor", "2 +", "(1 + 2", "1 / 0", "sqrt(1, 2)", "171!", "a = 1", "1;2", "2 3"]) {
      expect(() => evaluate(bad), bad).toThrow(CalcError);
    }
    expect(() => evaluate("9".repeat(301))).toThrow(/longer/);
    expect(() => evaluate("(".repeat(100) + "1" + ")".repeat(100))).toThrow(/nested/);
  });

  it("formats results", () => {
    expect(formatResult(7006751)).toBe("7006751");
    expect(formatResult(0.1 + 0.2)).toBe("0.3");
    expect(formatResult(2 ** 60)).toMatch(/^≈ /);
  });
});

// ───────────────────────── tools ─────────────────────────

const baseDeps = (over: Partial<AgentToolDeps> = {}): AgentToolDeps => ({
  now: () => new Date("2026-12-17T06:30:00Z"),
  timeZone: "Asia/Kolkata",
  ...over,
});
const signal = new AbortController().signal;
const tool = (deps: AgentToolDeps, name: string) => {
  const t = availableTools(deps).find((x) => x.name === name);
  if (!t) throw new Error(`${name} not offered`);
  return t;
};

describe("agent tools", () => {
  it("offers only tools whose backend exists", () => {
    expect(availableTools(baseDeps()).map((t) => t.name)).toEqual(["calculator", "datetime", "create_file"]);
    const all = availableTools(
      baseDeps({
        webSearch: async () => [],
        readUrl: async () => null,
        searchDocs: async () => [],
        remember: async () => "added",
        recall: async () => [],
      }),
    );
    expect(all.map((t) => t.name)).toEqual([
      "web_search",
      "read_url",
      "calculator",
      "datetime",
      "search_my_docs",
      "remember",
      "recall",
      "create_file",
    ]);
    for (const t of all) expect(t.spec.parameters.type).toBe("object");
  });

  it("calculator and datetime", async () => {
    const d = baseDeps();
    expect(await tool(d, "calculator").run({ expression: "1234*5678+99" }, d, signal)).toMatchObject({ ok: true, result: "1234*5678+99 = 7006751" });
    expect((await tool(d, "calculator").run({ expression: "rm -rf" }, d, signal)).ok).toBe(false);
    const dt = await tool(d, "datetime").run({}, d, signal);
    expect(dt.result).toMatch(/Thursday, 17 December 2026/);
    expect(dt.result).toMatch(/12:00\s*pm/i);
    expect((await tool(d, "datetime").run({ timezone: "Not/AZone" }, d, signal)).result).toMatch(/Asia\/Kolkata/);
  });

  it("web_search returns numbered placeholders and sources", async () => {
    const d = baseDeps({
      webSearch: async (q) => [
        { title: "Gold rate", url: "https://www.example.com/gold", snippet: `about ${q}` },
        { title: "Other", url: "https://news.example.org/x", snippet: "…" },
      ],
    });
    const r = await tool(d, "web_search").run({ query: "gold price" }, d, signal);
    expect(r.result).toContain("[#1] Gold rate");
    expect(r.result).toContain("[#2] Other");
    expect(r.sources).toEqual([
      { title: "Gold rate", url: "https://www.example.com/gold", domain: "example.com" },
      { title: "Other", url: "https://news.example.org/x", domain: "news.example.org" },
    ]);
    expect(r.label).toBe("Searched: gold price");
  });

  it("read_url refuses non-http links and clips long pages", async () => {
    const d = baseDeps({ readUrl: async () => ({ title: "Long", text: "x".repeat(10_000) }) });
    expect((await tool(d, "read_url").run({ url: "file:///etc/passwd" }, d, signal)).ok).toBe(false);
    const r = await tool(d, "read_url").run({ url: "https://example.com/a" }, d, signal);
    expect(r.ok).toBe(true);
    expect(r.result.length).toBeLessThan(2600);
    expect(r.label).toBe("Read example.com");
  });

  it("create_file makes a safe name and a known type", async () => {
    const d = baseDeps();
    const r = await tool(d, "create_file").run({ filename: "../../budget<>.csv", content: "a,b\n1,2" }, d, signal);
    expect(r.files).toEqual([{ name: "....budget.csv", mime: "text/csv", content: "a,b\n1,2" }]);
    const r2 = await tool(d, "create_file").run({ filename: "notes", content: "# hi" }, d, signal);
    expect(r2.files?.[0]?.name).toBe("notes.txt");
    expect((await tool(d, "create_file").run({ filename: "x.md", content: " " }, d, signal)).ok).toBe(false);
  });

  it("remember / recall / search_my_docs", async () => {
    const saved: string[] = [];
    const d = baseDeps({
      remember: async (f) => (saved.push(f), "added"),
      recall: async () => saved,
      searchDocs: async () => [{ filename: "bill.pdf", page: 2, text: "Total ₹1,200" }],
    });
    expect((await tool(d, "remember").run({ fact: "Likes chai" }, d, signal)).label).toBe("Saved to memory");
    expect((await tool(d, "recall").run({}, d, signal)).result).toBe("- Likes chai");
    expect((await tool(d, "search_my_docs").run({ query: "total" }, d, signal)).result).toContain("[Doc: bill.pdf, p.2]");
  });

  it("run_python: lists /data files, returns output, charts and files", async () => {
    const seen: string[] = [];
    const d = baseDeps({
      pythonFileNames: ["sales.csv"],
      runPython: async (code) => {
        seen.push(code);
        return { ok: true, stdout: "average: 166.67\n", stderr: "", images: ["iVBORw0KGgo="], files: [{ name: "summary.csv", content: "avg\n166.67" }] };
      },
    });
    const t = tool(d, "run_python");
    expect(t.spec.description).toContain("/data/sales.csv");
    expect(t.timeoutMs).toBeGreaterThan(30_000);
    const r = await t.run({ code: "print(1)" }, d, signal);
    expect(seen).toEqual(["print(1)"]);
    expect(r.ok).toBe(true);
    expect(r.result).toContain("average: 166.67");
    expect(r.result).toContain("1 chart(s) shown to the user");
    expect(r.label).toBe("Ran Python → 1 chart, 1 file");
    expect(r.files).toEqual([
      { name: "chart-1.png", mime: "image/png", content: "iVBORw0KGgo=", encoding: "base64", inline: true },
      { name: "summary.csv", mime: "text/csv", content: "avg\n166.67" },
    ]);
  });

  it("run_python: errors go back to the model; not offered without a sandbox", async () => {
    expect(availableTools(baseDeps()).some((t) => t.name === "run_python")).toBe(false);
    const d = baseDeps({
      runPython: async () => ({ ok: false, stdout: "", stderr: "", error: "Traceback…\nZeroDivisionError: division by zero", images: [], files: [] }),
    });
    expect(tool(d, "run_python").spec.description).toContain("no files attached");
    const r = await tool(d, "run_python").run({ code: "1/0" }, d, signal);
    expect(r.ok).toBe(false);
    expect(r.result).toContain("ZeroDivisionError");
    expect(r.label).toBe("Python failed: ZeroDivisionError: division by zero");
  });

  it("clip shortens long text", () => {
    expect(clip("a".repeat(50), 10)).toBe("aaaaaaaaaa… [cut]");
  });
});

// ───────────────────────── loop ─────────────────────────

/** Provider that plays one scripted reply per model call and records what it was sent. */
function scripted(replies: LLMStreamChunk[][], seen: LLMChatParams[] = []): LLMProvider {
  let i = 0;
  return {
    name: "fake",
    async *chatStream(p) {
      seen.push({ ...p, messages: p.messages.map((m) => ({ ...m })) });
      const reply = replies[Math.min(i++, replies.length - 1)]!;
      yield* reply;
    },
  };
}
const call = (name: string, args: Record<string, unknown>): LLMStreamChunk => ({ type: "tool_calls", calls: [{ name, arguments: args }] });
const done: LLMStreamChunk = { type: "done", tokensIn: 10, tokensOut: 5 };

function params(provider: LLMProvider, over: Partial<AgentRunParams> = {}) {
  const tokens: string[] = [];
  const steps: AgentStep[] = [];
  const deps = baseDeps({
    webSearch: async () => [{ title: "Jaipur", url: "https://example.com/jaipur", snippet: "Capital of Rajasthan" }],
    readUrl: async () => ({ title: "Jaipur page", text: "Jaipur is the capital." }),
  });
  const p: AgentRunParams = {
    provider,
    model: "qwen3:4b",
    messages: [
      { role: "system", content: "sys" },
      { role: "user", content: "q" },
    ],
    tools: availableTools(deps),
    deps,
    signal,
    think: false,
    sampling: { temperature: 0.7, topP: 0.8, maxTokens: 512 },
    numCtx: 4096,
    reserveForOutput: 1024,
    acquire: async () => () => {},
    onToken: (t) => tokens.push(t),
    onStep: (s) => steps.push(s),
    ...over,
  };
  return { p, tokens, steps };
}

describe("runAgent", () => {
  it("runs tools, feeds results back, then streams the answer", async () => {
    const seen: LLMChatParams[] = [];
    const provider = scripted(
      [[call("calculator", { expression: "6*7" }), done], [{ type: "content", text: "It is 42." }, done]],
      seen,
    );
    const { p, tokens, steps } = params(provider);
    const r = await runAgent(p);

    expect(tokens.join("")).toBe("It is 42.");
    expect(r.end).toBe("answered");
    expect(r.tokensIn).toBe(20);
    expect(steps).toEqual([
      { n: 1, tool: "calculator", label: "Calculating 6*7", status: "running" },
      { n: 1, tool: "calculator", label: "Calculated: 6*7 = 42", status: "done" },
    ]);
    expect(seen[0]!.tools?.map((t) => t.name)).toContain("calculator");
    const second = seen[1]!.messages;
    expect(second.at(-2)).toMatchObject({ role: "assistant", toolCalls: [{ name: "calculator" }] });
    expect(second.at(-1)).toEqual({ role: "tool", toolName: "calculator", content: "6*7 = 42" });
  });

  it("numbers web sources globally and deduplicates by URL", async () => {
    const seen: LLMChatParams[] = [];
    const provider = scripted(
      [
        [call("web_search", { query: "capital of rajasthan" }), done],
        [call("read_url", { url: "https://example.com/jaipur" }), done],
        [{ type: "content", text: "Jaipur [1]." }, done],
      ],
      seen,
    );
    const { p } = params(provider);
    const r = await runAgent(p);
    expect(r.sources).toEqual([{ n: 1, title: "Jaipur", url: "https://example.com/jaipur", domain: "example.com" }]);
    const toolMsgs = seen[2]!.messages.filter((m) => m.role === "tool");
    expect(toolMsgs[0]!.content).toContain("[1] Jaipur");
    expect(toolMsgs[1]!.content).toMatch(/^\[1\] Jaipur page/);
  });

  it("stops offering tools after max steps and asks for an answer", async () => {
    const seen: LLMChatParams[] = [];
    const provider = scripted([[call("datetime", {}), done]], seen); // always wants a tool
    const { p, steps } = params(provider, { maxSteps: 2 });
    const r = await runAgent(p);
    expect(r.end).toBe("max_steps");
    expect(steps.filter((s) => s.status === "done")).toHaveLength(2);
    expect(seen.at(-1)!.tools).toBeUndefined();
    expect(seen.at(-1)!.messages.at(-1)!.content).toMatch(/Tool budget used up/);
  });

  it("respects the time budget", async () => {
    let t = 0;
    const seen: LLMChatParams[] = [];
    const slow = scripted([[call("datetime", {}), done], [{ type: "content", text: "ok" }, done]], seen);
    const { p, steps } = params(slow, { budgetMs: 1000, clock: () => (t += 600) });
    const r = await runAgent(p);
    expect(r.end).toBe("budget");
    // The tool asked for after the budget ran out still ran; only the next round lost its tools.
    expect(steps.at(-1)).toMatchObject({ tool: "datetime", status: "done" });
    expect(seen).toHaveLength(2);
    expect(seen[1]!.tools).toBeUndefined();
  });

  it("stops at the daily cap", async () => {
    const seen: LLMChatParams[] = [];
    const provider = scripted([[call("datetime", {}), done], [{ type: "content", text: "ok" }, done]], seen);
    const logged: string[] = [];
    const { p, steps } = params(provider, { allowToolCall: async () => false, onToolCall: (n) => logged.push(n) });
    const r = await runAgent(p);
    expect(r.end).toBe("cap");
    expect(steps).toHaveLength(0);
    expect(logged).toHaveLength(0);
    expect(seen.at(-1)!.messages.at(-1)!.content).toMatch(/daily tool limit/);
  });

  it("turns tool errors and unknown tools into results instead of crashing", async () => {
    const seen: LLMChatParams[] = [];
    const provider = scripted(
      [[{ type: "tool_calls", calls: [{ name: "nope", arguments: {} }, { name: "web_search", arguments: { query: "x" } }] }, done], [{ type: "content", text: "sorry" }, done]],
      seen,
    );
    const { p, steps } = params(provider, {
      deps: baseDeps({ webSearch: async () => Promise.reject(new Error("down")) }),
      logError: () => {},
    });
    p.tools = availableTools(p.deps);
    const logged: [string, boolean][] = [];
    p.onToolCall = (n, ok) => logged.push([n, ok]);
    await runAgent(p);
    const tools = seen[1]!.messages.filter((m) => m.role === "tool");
    expect(tools[0]!.content).toMatch(/no tool named "nope"/);
    expect(tools[1]!.content).toMatch(/tool failed/);
    expect(steps.at(-1)!.status).toBe("failed");
    expect(logged).toEqual([["web_search", false]]);
  });

  it("shrinks old tool results to fit the context", () => {
    const msgs = [
      { role: "system" as const, content: "s" },
      { role: "tool" as const, content: "a".repeat(8000), toolName: "read_url" },
      { role: "tool" as const, content: "b".repeat(400), toolName: "calculator" },
    ];
    compactToolResults(msgs, 500);
    expect(msgs[1]!.content.length).toBeLessThan(320);
  });

  it("labels running steps", () => {
    expect(runningLabel("read_url", { url: "https://www.bbc.com/news" })).toBe("Reading bbc.com");
    expect(runningLabel("web_search", { query: "aaj ka mausam" })).toBe("Searching: aaj ka mausam");
  });
});

// ───────────────────────── wiring ─────────────────────────

describe("agent wiring", () => {
  it("maps tool calls and results to Ollama's message format", () => {
    expect(
      toOllamaMessages([
        { role: "assistant", content: "", toolCalls: [{ name: "calculator", arguments: { expression: "1+1" } }] },
        { role: "tool", toolName: "calculator", content: "1+1 = 2" },
        { role: "user", content: "hi" },
      ]),
    ).toEqual([
      { role: "assistant", content: "", tool_calls: [{ function: { name: "calculator", arguments: { expression: "1+1" } } }] },
      { role: "tool", content: "1+1 = 2", tool_name: "calculator" },
      { role: "user", content: "hi" },
    ]);
  });

  it("puts agent instructions in the prompt instead of the no-search rule", () => {
    const base = { now: new Date(), timeZone: "Asia/Kolkata", fineTuned: false };
    expect(buildSystemPrompt({ ...base, agent: true })).toContain(AGENT_PROMPT);
    expect(buildSystemPrompt({ ...base, agent: true })).not.toMatch(/No web search was done/);
    expect(buildSystemPrompt(base)).toMatch(/No web search was done/);
  });

  it("keeps agent turns on the main model", () => {
    expect(routeModel({ purpose: "answer", message: "hi", agent: true }, { main: "qwen3:4b", fast: "qwen3:1.7b" }, null)).toEqual({
      model: "qwen3:4b",
      reason: "agent",
    });
  });

  it("chat stream: agent turn sends steps + sources and saves them", async () => {
    const provider = scripted([
      [call("web_search", { query: "jaipur" }), done],
      [{ type: "content", text: "Jaipur [1]." }, done],
    ]);
    const deps = baseDeps({ webSearch: async () => [{ title: "J", url: "https://example.com/j", snippet: "s" }] });
    let saved: ChatResult | null = null;
    const stream = createChatStream(
      { conversationId: "c", userMessageId: "u", assistantMessageId: "a", message: "capital?", history: [], deepThink: false, wantTitle: false, agent: true },
      {
        provider,
        queue: new GenerationQueue(1, 5),
        model: "qwen3:4b",
        fineTuned: false,
        numCtx: 4096,
        timeZone: "Asia/Kolkata",
        agent: { tools: availableTools(deps), toolDeps: deps },
        research: async () => {
          throw new Error("normal search must not run in agent mode");
        },
      },
      signal,
      { onFinish: async (r) => void (saved = r) },
    );
    const events: ChatEvent[] = [];
    const parser = createSseParser((m) => {
      const e = toChatEvent(m.event, m.data);
      if (e) events.push(e);
    });
    const reader = stream.getReader();
    const dec = new TextDecoder();
    for (;;) {
      const { value, done: end } = await reader.read();
      if (end) break;
      parser.push(dec.decode(value, { stream: true }));
    }
    parser.end();

    expect(events.map((e) => e.event)).toEqual(["meta", "status", "step", "step", "status", "token", "sources", "done"]);
    expect(saved!.content).toBe("Jaipur [1].");
    expect(saved!.agentSteps).toEqual([{ n: 1, tool: "web_search", label: "Searched: jaipur", status: "done" }]);
    expect(saved!.sources).toEqual([{ n: 1, title: "J", url: "https://example.com/j", domain: "example.com" }]);
  });
});
