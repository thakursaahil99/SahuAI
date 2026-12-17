import { detectLang } from "@/lib/lang";
import { availableTools } from "@/lib/agent/tools";
import { buildSystemPrompt, formatPromptDate } from "@/lib/llm/system-prompt";
import { createThinkFilter } from "@/lib/llm/think-filter";
import type { LLMProvider, LLMToolCall } from "@/lib/llm/types";
import { formatSourcesForPrompt } from "@/lib/search/pipeline";
import { gradeAnswer, gradeToolCall, isCritical, type EvalCase, type EvalResult } from "./grade";

/** The tools as the model sees them in agent mode; they are offered, never run. */
const TOOL_SPECS = availableTools({
  now: () => new Date(),
  timeZone: "Asia/Kolkata",
  webSearch: async () => [],
  readUrl: async () => null,
  searchDocs: async () => [],
  remember: async () => "added",
  recall: async () => [],
}).map((t) => t.spec);

export interface EvalModelDeps {
  provider: LLMProvider;
  model: string;
  fineTuned: boolean;
  timeZone: string;
}

/** Asks one question with the app's real system prompt and grades the answer. The guardrails are not in between: this tests the model itself. */
export async function runEvalCase(c: EvalCase, deps: EvalModelDeps, signal: AbortSignal): Promise<EvalResult> {
  const now = new Date();
  const isTool = c.tool !== undefined;
  const system = buildSystemPrompt({
    now,
    timeZone: deps.timeZone,
    fineTuned: deps.fineTuned,
    agent: isTool,
    userLang: detectLang(c.prompt),
    web: c.sources
      ? {
          kind: "sources",
          block: formatSourcesForPrompt(
            {
              status: "ok",
              query: c.prompt,
              sources: c.sources.map((s, i) => ({ n: i + 1, title: s.title, url: s.url, domain: new URL(s.url).hostname })),
              passages: c.sources.map((s, i) => ({ n: i + 1, text: s.text })),
            },
            formatPromptDate(now, deps.timeZone),
          ),
        }
      : { kind: "off" },
  });
  const started = performance.now();
  const filter = createThinkFilter();
  const calls: LLMToolCall[] = [];
  let answer = "";
  let tokensOut = 0;
  for await (const chunk of deps.provider.chatStream({
    model: deps.model,
    messages: [{ role: "system", content: system }, { role: "user", content: c.prompt }],
    think: false,
    // Same sampling as the chat. Temperature 0 made thinking models reason in circles (qwen3:4b: 1,500+ tokens for "who made you").
    temperature: 0.7,
    topP: 0.8,
    maxTokens: 1500,
    signal,
    ...(isTool && { tools: TOOL_SPECS }),
  })) {
    if (chunk.type === "content") answer += filter.push(chunk.text);
    else if (chunk.type === "tool_calls") calls.push(...chunk.calls);
    else if (chunk.type === "done") tokensOut = chunk.tokensOut;
  }
  answer = (answer + filter.flush()).trim();
  const fails = isTool ? gradeToolCall(c, calls) : gradeAnswer(c, answer);
  return {
    id: c.id,
    cat: c.cat,
    pass: fails.length === 0,
    fails,
    critical: isCritical(c),
    ms: Math.round(performance.now() - started),
    tokensOut,
    answer: (isTool && calls.length ? `[tool] ${calls.map((x) => `${x.name}(${JSON.stringify(x.arguments)})`).join(", ")}` : answer).slice(0, 1500),
  };
}
