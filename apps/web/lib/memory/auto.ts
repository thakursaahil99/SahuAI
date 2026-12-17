import { MAX_MEMORY_CHARS } from "@sahu/shared";
import type { Db } from "@/lib/db/types";
import type { EmbeddingProvider } from "@/lib/llm/embeddings";
import type { GenerationQueue } from "@/lib/llm/queue";
import { createThinkFilter } from "@/lib/llm/think-filter";
import type { LLMProvider } from "@/lib/llm/types";
import { parseRememberCommand } from "./extract";
import { cosine } from "./recall";
import { addMemory, listMemories } from "./repo";

/**
 * Background memory (build prompt §14.6, Phase 16): only for users who turned it on in Settings.
 * After an answer, if the user's message talks about themselves, a small model call pulls out at
 * most 2 lasting facts ("I'm a teacher in Shimla", "I prefer short answers"). Sensitive topics are
 * refused by the prompt AND by a word filter, numbers like passwords/IDs are masked, and near
 * duplicates are skipped. Everything saved shows up in Settings → Memory to edit or delete.
 */

/** Cheap gate so ordinary questions never cost a model call: first-person words in EN / Hinglish / Hindi. */
const PERSONAL =
  /(?<![\p{L}])(i|i'm|im|i am|i've|my|mine|me|myself|main|mai|mera|meri|mere|mujhe|mujhko|hum|hamara|hamari|मैं|मेरा|मेरी|मेरे|मुझे|हम|हमारा)(?![\p{L}])/iu;

export function looksPersonal(message: string): boolean {
  const text = message.trim();
  if (text.length < 12 || text.length > 2000) return false;
  if (parseRememberCommand(text)) return false; // explicit "yaad rakhna" is saved by the normal path
  return PERSONAL.test(text);
}

/** Never stored, even if the model returns it (special-category data, credentials). */
const SENSITIVE =
  /\b(password|pin|otp|cvv|aadhaar|aadhar|pan card|bank account|account number|ifsc|credit card|debit card|salary|loan|debt|religion|caste|politic|vote|sexual|sexuality|gay|lesbian|pregnan|disease|diagnos|medicine|medication|depress|anxiety|hiv|cancer|therapy)\w*/i;

export function parseFacts(raw: string): string[] {
  try {
    const json = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)) as { facts?: unknown };
    if (!Array.isArray(json.facts)) return [];
    return json.facts
      .filter((f): f is string => typeof f === "string")
      .map((f) => f.replace(/\s+/g, " ").trim())
      .filter((f) => f.length >= 8 && f.length <= MAX_MEMORY_CHARS && !SENSITIVE.test(f))
      .slice(0, 2);
  } catch {
    return [];
  }
}

const PROMPT = `You help an assistant remember useful things about its user across chats.
From the user's message below, extract at most 2 LASTING facts about the user that would help in future chats:
their name, job or studies, city, language preference, how they like answers, long-term goals, interests, family role.
Do NOT extract: one-time requests or questions, things about other people, anything temporary ("I'm hungry"),
and never health, religion, caste, politics, sexuality, money/salary/loans, passwords, ID or account numbers.
Write each fact as a short third-person sentence in English, like "Is a school teacher in Shimla." or "Prefers short answers."
Reply only with JSON: {"facts": []} (an empty list is the usual answer).`;

export interface AutoMemoryDeps {
  provider: LLMProvider;
  queue: GenerationQueue;
  model: string;
  embedder: EmbeddingProvider;
}

/** Returns the facts that were saved (for logs/tests). Never throws. */
export async function extractAndSaveMemories(
  db: Db,
  deps: AutoMemoryDeps,
  userId: string,
  message: string,
  signal: AbortSignal = AbortSignal.timeout(180_000),
): Promise<string[]> {
  try {
    let raw = "";
    const release = await deps.queue.acquire(signal);
    try {
      const filter = createThinkFilter();
      for await (const chunk of deps.provider.chatStream({
        model: deps.model,
        messages: [
          { role: "system", content: PROMPT },
          { role: "user", content: `User's message:\n"""${message.slice(0, 1500)}"""` },
        ],
        think: false,
        format: "json",
        temperature: 0.1,
        maxTokens: 200,
        signal,
      })) {
        if (chunk.type === "content") raw += filter.push(chunk.text);
      }
      raw += filter.flush();
    } finally {
      release();
    }
    const facts = parseFacts(raw);
    if (!facts.length) return [];

    const existing = await listMemories(db, userId);
    const vectors = await deps.embedder.embed(facts, "document", signal).catch(() => null);
    const saved: string[] = [];
    for (const [i, fact] of facts.entries()) {
      const v = vectors?.[i];
      // Near duplicates of what's already known (same meaning, other words) are skipped.
      if (v && existing.some((m) => m.embedding && cosine(v, m.embedding) > 0.9)) continue;
      const r = await addMemory(db, userId, fact, { source: "auto", embedding: v });
      if (r.status === "added") saved.push(r.memory.content);
    }
    return saved;
  } catch (err) {
    if (!signal.aborted) console.warn("[memory] auto-memory failed:", err instanceof Error ? err.message : err);
    return [];
  }
}
