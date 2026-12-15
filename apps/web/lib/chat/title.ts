import { MAX_TITLE_CHARS } from "@sahu/shared";
import type { GenerationQueue } from "@/lib/llm/queue";
import { createThinkFilter } from "@/lib/llm/think-filter";
import type { LLMProvider } from "@/lib/llm/types";

/**
 * Auto conversation title (§4.1): one tiny non-thinking generation after the
 * first answer. Falls back to the start of the user's message if the model
 * fails or the server is busy.
 */

const TITLE_TIMEOUT_MS = 20_000;

/** Instant placeholder title, used until (or instead of) the model's title. */
export function fallbackTitle(message: string): string {
  const oneLine = message.replace(/\s+/g, " ").trim();
  if (oneLine.length <= 48) return oneLine || "New chat";
  const cut = oneLine.slice(0, 48);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 24 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

/** Strips quotes, "Title:" prefixes, markdown and trailing punctuation models like to add. */
export function cleanTitle(raw: string): string | null {
  let t = raw.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  t = t
    .replace(/^(title|शीर्षक)\s*[:：-]\s*/i, "")
    .replace(/[*_#`]/g, "")
    .replace(/^["'“”‘’«»]+|["'“”‘’«»]+$/g, "")
    .replace(/[.。!?:;,]+$/u, "")
    .trim();
  if (!t) return null;
  return t.length > MAX_TITLE_CHARS ? `${t.slice(0, MAX_TITLE_CHARS - 1)}…` : t;
}

export async function generateTitle(
  deps: { provider: LLMProvider; queue: GenerationQueue; model: string },
  userMessage: string,
  answer: string,
  parentSignal: AbortSignal,
): Promise<string | null> {
  // Always-thinking models would keep the GPU busy for 10+ s per title, delaying the user's
  // next message: keep the instant fallback title (start of the message) instead.
  if (await deps.provider.alwaysThinks?.(deps.model).catch(() => false)) return null;
  const signal = AbortSignal.any([parentSignal, AbortSignal.timeout(TITLE_TIMEOUT_MS)]);
  const release = await deps.queue.acquire(signal);
  try {
    const filter = createThinkFilter();
    let out = "";
    for await (const chunk of deps.provider.chatStream({
      model: deps.model,
      think: false,
      signal,
      temperature: 0.3,
      topP: 0.8,
      maxTokens: 24,
      messages: [
        {
          role: "system",
          content:
            "You write very short chat titles. Reply with ONLY the title: 2 to 6 words, same language and script as the user's message (Hindi, Hinglish or English), no quotes, no emoji, no ending punctuation.",
        },
        {
          role: "user",
          content: `User's message:\n${userMessage.slice(0, 600)}\n\nAssistant's reply (start):\n${answer.slice(0, 400)}\n\nTitle:`,
        },
      ],
    })) {
      if (chunk.type === "content") out += filter.push(chunk.text);
    }
    out += filter.flush();
    return cleanTitle(out);
  } finally {
    release();
  }
}
