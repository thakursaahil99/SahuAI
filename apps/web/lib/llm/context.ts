import type { LLMMessage } from "./types";

/**
 * Context-window budgeting (build prompt §7: num_ctx 8192, trim the oldest turns first).
 *
 * We don't ship the Qwen tokenizer to the server, so we estimate. The estimate
 * is deliberately pessimistic: Devanagari costs far more tokens per character
 * than English or Hinglish (Roman script).
 */

const MESSAGE_OVERHEAD_TOKENS = 6; // role markers / special tokens per message

export function estimateTokens(text: string): number {
  const devanagari = text.match(/[ऀ-ॿ]/g)?.length ?? 0;
  const other = text.length - devanagari;
  return Math.ceil(devanagari / 1.5 + other / 3.2);
}

export function estimateMessageTokens(m: LLMMessage): number {
  return estimateTokens(m.content) + MESSAGE_OVERHEAD_TOKENS;
}

export interface ContextInput {
  system: string;
  /** Earlier turns, oldest first. */
  history: LLMMessage[];
  /** The new user message. */
  user: string;
  numCtx: number;
  /** Tokens kept free for the answer (must match the generation cap). */
  reserveForOutput: number;
}

export interface ContextResult {
  messages: LLMMessage[];
  /** How many history messages were dropped to fit. */
  dropped: number;
  estimatedTokens: number;
}

/**
 * Builds [system, ...recent history, user] within `numCtx - reserveForOutput`.
 * Drops whole history messages from the oldest end, and never lets the kept
 * history start with an assistant message (that would orphan an answer from
 * its question).
 */
export function fitToContext(input: ContextInput): ContextResult {
  const system: LLMMessage = { role: "system", content: input.system };
  const user: LLMMessage = { role: "user", content: input.user };
  const budget = input.numCtx - input.reserveForOutput;

  const fixed = estimateMessageTokens(system) + estimateMessageTokens(user);
  let used = fixed;

  // Walk backwards from the newest turn, keeping as much as fits.
  let firstKept = input.history.length;
  for (let i = input.history.length - 1; i >= 0; i--) {
    const cost = estimateMessageTokens(input.history[i]!);
    if (used + cost > budget) break;
    used += cost;
    firstKept = i;
  }

  // Don't start on an orphaned assistant reply.
  while (firstKept < input.history.length && input.history[firstKept]!.role === "assistant") {
    used -= estimateMessageTokens(input.history[firstKept]!);
    firstKept++;
  }

  const kept = input.history.slice(firstKept);
  return {
    messages: [system, ...kept, user],
    dropped: firstKept,
    estimatedTokens: used,
  };
}
