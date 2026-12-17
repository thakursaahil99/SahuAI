import type { GenerationQueue } from "@/lib/llm/queue";
import { createThinkFilter } from "@/lib/llm/think-filter";
import type { LLMProvider } from "@/lib/llm/types";
import type { CanvasKind } from "./repo";

/**
 * "Ask Sahu" in the canvas (build prompt §11.6 / §14.7): edit the whole canvas from an
 * instruction ("isko formal bana do"), or act on the selected text (Explain · Rewrite ·
 * Translate · Shorten · Fix). The model returns only the new text; we splice it in.
 *
 * Sized for a 4k context: a whole-canvas edit is limited to MAX_AI_CHARS (select a part for
 * bigger canvases), a selection edit sends the selection plus a little text around it.
 */

export const CANVAS_ACTIONS = ["explain", "rewrite", "translate", "shorten", "fix"] as const;
export type CanvasAction = (typeof CANVAS_ACTIONS)[number];
export const MAX_AI_CHARS = 6000;
const CONTEXT_CHARS = 600;

const ACTION_TEXT: Record<CanvasAction, string> = {
  explain: "Explain this part simply (2–5 sentences, in the language the user writes in). Do not rewrite it.",
  rewrite: "Rewrite this part to read better: clearer, same meaning, same language.",
  translate: "Translate this part: Hindi/Hinglish → English, English → Hindi (Devanagari). Keep formatting.",
  shorten: "Make this part shorter (about half), keeping the key points.",
  fix: "Fix mistakes in this part: grammar and spelling for text; bugs for code. Change nothing else.",
};

export interface CanvasAiInput {
  content: string;
  kind: CanvasKind;
  language?: string | null;
  /** Free text ("make it formal"), or one of the toolbar actions. */
  instruction?: string;
  action?: CanvasAction;
  /** Character range of the selected text, if any. */
  selection?: { start: number; end: number };
}

export type CanvasAiResult = { type: "edit"; content: string; note: string } | { type: "explain"; text: string };

export class CanvasAiError extends Error {}

/** Removes one wrapping ``` fence and stray "Here is…" lead-ins the model may add. Exported for tests. */
export function cleanModelText(raw: string): string {
  let t = raw.trim();
  const fence = /^```[\w+-]*\n([\s\S]*?)\n```$/.exec(t);
  if (fence) t = fence[1]!;
  return t.replace(/^(here(?:'s| is) (?:the )?(?:updated|revised|rewritten|new) [^:\n]*:\s*\n)/i, "");
}

function what(kind: CanvasKind, language?: string | null): string {
  if (kind === "html") return "an HTML page";
  if (kind === "code") return `${language ? `${language} ` : ""}code`;
  return "a Markdown document";
}

export async function runCanvasAi(
  input: CanvasAiInput,
  deps: { provider: LLMProvider; queue: GenerationQueue; model: string },
  signal: AbortSignal,
): Promise<CanvasAiResult> {
  const { content, kind } = input;
  const sel = input.selection && input.selection.end > input.selection.start ? input.selection : null;
  const task = input.action ? ACTION_TEXT[input.action] : (input.instruction ?? "").trim();
  if (!task) throw new CanvasAiError("Tell Sahu what to change.");

  let prompt: string;
  if (sel) {
    const selected = content.slice(sel.start, sel.end);
    if (selected.length > MAX_AI_CHARS) throw new CanvasAiError("That selection is too long — select a smaller part.");
    const before = content.slice(Math.max(0, sel.start - CONTEXT_CHARS), sel.start);
    const after = content.slice(sel.end, sel.end + CONTEXT_CHARS);
    prompt = [
      `The user is editing ${what(kind, input.language)}. Text just before the selected part:\n"""${before}"""`,
      `Text just after it:\n"""${after}"""`,
      `SELECTED PART:\n"""${selected}"""`,
      input.action === "explain"
        ? `Task: ${task}`
        : `Task: ${task}\nReply with ONLY the new text for the selected part — no quotes, no explanation, no code fences.`,
    ].join("\n\n");
  } else {
    if (input.action === "explain") throw new CanvasAiError("Select the part you want explained.");
    if (content.length > MAX_AI_CHARS) throw new CanvasAiError(`This canvas is long — select the part to change (up to ${MAX_AI_CHARS} characters at a time).`);
    prompt = [
      `Here is ${what(kind, input.language)}:\n"""${content}"""`,
      `Task: ${task}`,
      "Reply with ONLY the complete new version — no explanation before or after, no code fences.",
    ].join("\n\n");
  }

  const release = await deps.queue.acquire(signal);
  let raw = "";
  try {
    const filter = createThinkFilter();
    for await (const chunk of deps.provider.chatStream({
      model: deps.model,
      messages: [
        { role: "system", content: "You are Sahu AI, a careful writing and coding assistant editing a canvas with the user." },
        { role: "user", content: prompt },
      ],
      think: false,
      temperature: 0.3,
      maxTokens: 2500,
      signal,
    })) {
      if (chunk.type === "content") raw += filter.push(chunk.text);
    }
    raw += filter.flush();
  } finally {
    release();
  }
  const text = cleanModelText(raw);
  if (!text) throw new CanvasAiError("Sahu didn't return any text — please try again.");
  if (input.action === "explain") return { type: "explain", text };
  const next = sel ? content.slice(0, sel.start) + text + content.slice(sel.end) : text;
  const note = input.action ? `${input.action[0]!.toUpperCase()}${input.action.slice(1)}${sel ? " (selection)" : ""}` : task.slice(0, 120);
  return { type: "edit", content: next, note };
}
