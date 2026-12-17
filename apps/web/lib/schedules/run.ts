import type { ChatSource } from "@sahu/shared";
import type { GenerationQueue } from "@/lib/llm/queue";
import { buildSystemPrompt, formatPromptDate } from "@/lib/llm/system-prompt";
import { createThinkFilter } from "@/lib/llm/think-filter";
import type { LLMProvider } from "@/lib/llm/types";
import { formatSourcesForPrompt, type WebSearchResult } from "@/lib/search/pipeline";

export interface ScheduledRunDeps {
  provider: LLMProvider;
  queue: GenerationQueue;
  model: string;
  timeZone: string;
  /** Web search for the prompt (null = search off on this server). */
  search: ((q: string, signal: AbortSignal) => Promise<WebSearchResult>) | null;
  now?: () => Date;
}

/** One run of a scheduled task: optional web search, then a normal Sahu answer. */
export async function runScheduledPrompt(
  input: { title: string; prompt: string; search: boolean },
  deps: ScheduledRunDeps,
  signal: AbortSignal,
): Promise<{ title: string; markdown: string; sources: ChatSource[] }> {
  const now = deps.now?.() ?? new Date();
  let web: Parameters<typeof buildSystemPrompt>[0]["web"] = { kind: "off" };
  let sources: ChatSource[] = [];
  if (input.search && deps.search) {
    const r = await deps.search(input.prompt, signal).catch((): WebSearchResult => ({ status: "failed", query: input.prompt, reason: "error" }));
    if (r.status === "ok" && r.passages.length) {
      web = { kind: "sources", block: formatSourcesForPrompt(r, formatPromptDate(now, deps.timeZone)) };
      sources = r.sources;
    } else web = { kind: "failed" };
  }
  const release = await deps.queue.acquire(signal);
  let text = "";
  try {
    const filter = createThinkFilter();
    for await (const chunk of deps.provider.chatStream({
      model: deps.model,
      messages: [
        { role: "system", content: buildSystemPrompt({ now, timeZone: deps.timeZone, fineTuned: false, web }) },
        { role: "user", content: `${input.prompt}\n\n(This is a scheduled task "${input.title}" running automatically — answer directly, no follow-up questions.)` },
      ],
      think: false,
      temperature: 0.5,
      maxTokens: 1200,
      signal,
    })) {
      if (chunk.type === "content") text += filter.push(chunk.text);
    }
    text += filter.flush();
  } finally {
    release();
  }
  if (!text.trim()) throw new Error("The model returned an empty answer.");
  return { title: input.title, markdown: text.trim(), sources };
}
