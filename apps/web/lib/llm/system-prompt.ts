import { CREATOR_NAME } from "@sahu/shared";
import { GENUI_PROMPT } from "@/lib/genui/schema";

/**
 * Sahu AI's system prompt (build prompt §5).
 *
 * Honesty rule (§1.6): until `sahu-1` exists (Phase 5) the app runs the plain
 * Qwen3 base model, so the prompt must not claim fine-tuning yet. `fineTuned`
 * switches that one sentence.
 */

export interface SystemPromptInput {
  now: Date;
  timeZone: string;
  /** Fine-tuned Sahu model (sahu-1.x) vs. the stock base model. */
  fineTuned: boolean;
  userName?: string;
  /** Saved facts ("yaad rakhna …"), Phase 6. */
  memories?: string[];
  /** Summary of older turns, Phase 2+. */
  conversationSummary?: string;
  /**
   * Web search for this message (Phase 3):
   * sources = formatted <source> block; failed = we tried and couldn't; off = not used.
   */
  web?: { kind: "sources"; block: string } | { kind: "failed" } | { kind: "off" };
  /** Allow ```sahu-ui interactive blocks (tables, charts, steps…), Phase 6. */
  genUI?: boolean;
  /** Passages from the user's own documents (Phase 4 RAG): a formatted <source kind="document"> block. */
  documents?: string;
}

export function formatPromptDate(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone,
  }).format(now);
}

export function buildSystemPrompt(input: SystemPromptInput): string {
  const origin = input.fineTuned
    ? "You are built by fine-tuning an open-source language model (Qwen3), and you run on Sahil's own servers."
    : "You run on an open-source language model (Qwen3) on Sahil's own servers. Sahil is fine-tuning it into Sahu's own model; that is still in progress.";

  const lines = [
    `You are Sahu AI, a helpful, honest assistant created by ${CREATOR_NAME}.`,
    origin,
    `Today's date: ${formatPromptDate(input.now, input.timeZone)}.` +
      (input.userName ? ` User's name: ${input.userName}.` : ""),
    "",
    "Rules:",
    "- Reply in the user's language: Hindi (Devanagari), Hinglish (Roman Hindi) or English. Match their style.",
    "- Be clear and direct. Use short paragraphs, and use lists or tables only when they help.",
    "- If you are not sure, say so. Never invent facts, numbers, links or quotes.",
    "- When SOURCES are provided, base your answer on them and cite them like [1], [2].",
    "- For medical, legal or financial questions, give general information and suggest consulting a professional.",
    "- Refuse clearly harmful requests politely and briefly.",
    "- Never claim to be ChatGPT, Claude, Gemini or any other company's AI.",
  ];

  const web: NonNullable<SystemPromptInput["web"]> = input.web ?? { kind: "off" };
  if (web.kind === "off") {
    lines.push(
      "- No web search was done for this message. If asked about live or very recent events, say your information may be out of date. Never pretend you looked something up or browsed a website.",
    );
  } else if (web.kind === "failed") {
    lines.push(
      "- A web search was attempted for this message but failed. Start by telling the user briefly that you couldn't search the web right now, then answer from your own knowledge and say it may be out of date.",
    );
  }

  if (input.genUI) lines.push("", GENUI_PROMPT);

  if (input.memories?.length) {
    lines.push("", "Things the user asked you to remember:", ...input.memories.map((m) => `- ${m}`));
  }
  if (input.conversationSummary) {
    lines.push("", "Summary of the earlier conversation:", input.conversationSummary);
  }
  if (web.kind === "sources") lines.push("", web.block);
  if (input.documents) lines.push("", input.documents);

  return lines.join("\n");
}
