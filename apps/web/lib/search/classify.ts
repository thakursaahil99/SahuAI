import type { LLMMessage, LLMProvider } from "@/lib/llm/types";
import type { GenerationQueue } from "@/lib/llm/queue";
import { createThinkFilter } from "@/lib/llm/think-filter";

/**
 * "Search: Auto" (build prompt §4.2): a tiny JSON classification prompt decides
 * whether a message needs fresh web results, and writes the search query.
 * Obvious cases are decided by cheap rules first, so greetings and coding
 * questions don't pay for an extra model call.
 */

export interface SearchDecision {
  search: boolean;
  query: string;
  /** How it was decided (for logs/tests). */
  by: "rule" | "model" | "fallback";
}

const NO_SEARCH =
  /^(hi+|hello|hey|hii+|namaste|namaskar|thanks?|thank you|thx|shukriya|dhanyavaad|ok(ay)?|bye|good (morning|night|evening)|kaise ho|kya haal|tum kaun ho|who are you)\b[\s!.?]*$/i;

/** Signals that the answer depends on current information. */
export const FRESHNESS =
  /\b(aaj|today|tonight|abhi|abhi[- ]?abhi|latest|news|khabar|current(ly)?|recent(ly)?|this (week|month|year)|is (hafte|mahine|saal)|price|prices|rate|kitne ka|kitne ki|keemat|stock|share price|score|match|weather|mausam|election|chunav|result|release date|launch(ed)?|20(2[4-9]|3\d))\b|आज|अभी|ताज़ा|खबर|कीमत|मौसम/i;

export function quickDecision(message: string): SearchDecision | null {
  const m = message.trim();
  if (m.length < 4 || NO_SEARCH.test(m)) return { search: false, query: "", by: "rule" };
  if (/```/.test(m)) return { search: false, query: "", by: "rule" }; // code help
  return null;
}

export function searchQueryFrom(message: string): string {
  return message.replace(/\s+/g, " ").trim().slice(0, 200);
}

/** Parses the model's JSON reply; tolerant of extra text around it. */
export function parseDecision(raw: string, message: string): SearchDecision | null {
  const json = /\{[\s\S]*\}/.exec(raw)?.[0];
  if (!json) return null;
  try {
    const obj = JSON.parse(json) as { needs_search?: unknown; query?: unknown };
    const needs = obj.needs_search === true || obj.needs_search === "true";
    const query = typeof obj.query === "string" && obj.query.trim() ? obj.query.trim().slice(0, 200) : searchQueryFrom(message);
    return { search: needs, query: needs ? query : "", by: "model" };
  } catch {
    return null;
  }
}

function classifierPrompt(today: string): string {
  return [
    `You decide whether a chat message needs a live web search. Today's date: ${today}.`,
    'Reply with ONLY JSON: {"needs_search": true or false, "query": "..."}',
    "needs_search = true for: news and recent events, prices, rates, scores, weather, people's current jobs or positions, anything with today/latest/current/abhi/aaj, releases and launches, facts that change over time, or specific things you may not know.",
    "needs_search = false for: greetings and chit-chat, coding, maths, writing, translation, explaining stable concepts, questions about the assistant itself, personal advice.",
    "query: a short keyword query for a web search engine (max 10 words). Resolve words like 'uska'/'it'/'that' using the conversation. Use English keywords unless the topic is local to India in Hindi.",
  ].join("\n");
}

export async function decideSearch(
  message: string,
  recent: LLMMessage[],
  deps: { provider: LLMProvider; queue: GenerationQueue; model: string; today: string; timeoutMs?: number },
  signal: AbortSignal,
): Promise<SearchDecision> {
  const quick = quickDecision(message);
  if (quick) return quick;

  const fallback = (): SearchDecision =>
    FRESHNESS.test(message)
      ? { search: true, query: searchQueryFrom(message), by: "fallback" }
      : { search: false, query: "", by: "fallback" };

  // A model that always reasons would spend 10–20 s thinking about this yes/no question
  // before the real answer even starts: use the instant keyword rules instead.
  if (await deps.provider.alwaysThinks?.(deps.model).catch(() => false)) {
    return { ...fallback(), by: "rule" };
  }

  const context = recent
    .slice(-4)
    .map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content.slice(0, 300)}`)
    .join("\n");

  const s = AbortSignal.any([signal, AbortSignal.timeout(deps.timeoutMs ?? 20_000)]);
  let release: (() => void) | undefined;
  try {
    release = await deps.queue.acquire(s);
    const filter = createThinkFilter();
    let out = "";
    for await (const chunk of deps.provider.chatStream({
      model: deps.model,
      think: false,
      format: "json",
      signal: s,
      temperature: 0,
      maxTokens: 60,
      messages: [
        { role: "system", content: classifierPrompt(deps.today) },
        {
          role: "user",
          content: `${context ? `Conversation so far:\n${context}\n\n` : ""}New message: ${message.slice(0, 1000)}`,
        },
      ],
    })) {
      if (chunk.type === "content") out += filter.push(chunk.text);
    }
    out += filter.flush();
    return parseDecision(out, message) ?? fallback();
  } catch (err) {
    if (signal.aborted) throw err;
    return fallback();
  } finally {
    release?.();
  }
}
