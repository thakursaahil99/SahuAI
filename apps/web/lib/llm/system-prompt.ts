import { CREATOR_NAME } from "@sahu/shared";
import { GENUI_PROMPT, genUIPromptFor, type GenUIKind } from "@/lib/genui/schema";
import type { TextLang } from "@/lib/lang";
import { VISION_PROMPT } from "@/lib/vision/images";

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
  /** Only these card types (short prompt). Absent = all of them. */
  genUIKinds?: GenUIKind[];
  /** 🤖 Agent mode (Phase 12): the model has tools; replaces the "no web search was done" rule. */
  agent?: boolean;
  /** Spoken conversation (📞 voice call): answers are read aloud, so keep them short and plain. */
  voice?: boolean;
  /** Passages from the user's own documents (Phase 4 RAG): a formatted <source kind="document"> block. */
  documents?: string;
  /** 📷 The user attached photos (Phase 14): read them carefully, OCR, add up bills. */
  vision?: boolean;
  /** How the user wrote this message (lib/lang). Small models otherwise answer Roman Hindi in Devanagari. */
  userLang?: TextLang;
  /** Corrected answers to similar questions (lib/learning), a formatted block. */
  lessons?: string;
  /** 🤖 Custom Sahu Agent block (Phase 16, lib/agents agentPersonaPrompt). */
  persona?: string;
}

/** Agent mode: when to use which tool, and how to answer afterwards. */
export const AGENT_PROMPT = [
  "Agent mode: you can call tools. Use them only when they help:",
  "- current facts, news, prices, scores → web_search, then read_url on the best result for details;",
  "- any arithmetic beyond the trivial → call calculator right away; don't work it out in your reasoning first;",
  "- today's date or time → datetime; the user's uploaded files → search_my_docs;",
  "- calculations on data, statistics, tables, charts, the user's CSV files → run_python (attached files are already in /data — read them directly, don't search for them first; print the numbers you need);",
  "- remember only when the user asks you to; create_file when they want something to download.",
  "Don't call tools for greetings or things you already know well. Call one tool at a time and read its result before the next.",
  "When done, answer in the language and script of the user's own message — not the language of the pages or tool results you read.",
  "Cite web results like [1], [2] using the numbers in the tool results. Never invent a source.",
].join("\n");

/** Said explicitly for Hinglish only: evals showed qwen3:4b answering it in Devanagari despite the general rule. */
export const HINGLISH_PROMPT =
  "The user's message is in Hinglish (Hindi written in English letters). Write your reply in Hinglish too, in English letters, e.g. \"Shimla Himachal ki capital hai.\" Do not use Devanagari script. Only if the user asks for another language or script (for example a translation), use that one.";

/** For voice calls: the answer is spoken sentence by sentence, so long or formatted replies sound bad and are slow. */
export const VOICE_PROMPT =
  "This is a spoken conversation: your reply will be read aloud. Answer in 1–4 short, natural sentences. No tables, code, lists, headings, links or emoji unless the user asks for them; say numbers the way people speak them.";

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
    : "You run on an open-source model (Qwen3) on Sahil's own servers; Sahu's own fine-tuned model is still in progress.";

  // Short on purpose (every prompt token costs ~20 ms on a small GPU), and the same for everyone up
  // to the date line, so the model server can reuse its cache of this part between users.
  const lines = [
    `You are Sahu AI, a helpful, honest assistant created by ${CREATOR_NAME}. ${origin}`,
    "Rules:",
    "- Reply in the user's language and script: Hindi (Devanagari), Hinglish (Roman Hindi) or English.",
    "- Be clear and brief. Lists or tables only when they help.",
    "- If unsure, say so. Never invent facts, numbers, links, quotes or sources.",
    "- Medical, legal or money questions: general information, and suggest a professional.",
    "- Refuse clearly harmful requests politely and briefly.",
    "- Never claim to be ChatGPT, Claude, Gemini or any other company's AI.",
  ];

  const web: NonNullable<SystemPromptInput["web"]> = input.web ?? { kind: "off" };
  if (input.agent) {
    lines.push("", AGENT_PROMPT);
  } else if (web.kind === "off") {
    lines.push(
      "- No web search was done for this message: for live or recent events, say your information may be out of date. Never pretend you looked something up.",
    );
  } else if (web.kind === "failed") {
    lines.push(
      "- A web search was attempted for this message but failed. Start by telling the user briefly that you couldn't search the web right now, then answer from your own knowledge and say it may be out of date.",
    );
  }

  lines.push("", `Today's date: ${formatPromptDate(input.now, input.timeZone)}.` + (input.userName ? ` User's name: ${input.userName}.` : ""));

  if (input.vision) lines.push("", VISION_PROMPT);
  if (input.voice) lines.push("", VOICE_PROMPT);
  else if (input.genUI) lines.push("", input.genUIKinds?.length ? genUIPromptFor(input.genUIKinds) : GENUI_PROMPT);

  if (input.persona) lines.push("", input.persona);

  if (input.memories?.length) {
    lines.push("", "Things the user asked you to remember:", ...input.memories.map((m) => `- ${m}`));
  }
  if (input.lessons) lines.push("", input.lessons);
  if (input.conversationSummary) {
    lines.push("", "Summary of the earlier conversation:", input.conversationSummary);
  }
  if (web.kind === "sources") lines.push("", web.block);
  if (input.documents) lines.push("", input.documents);
  // Last, so it isn't lost behind long sources.
  if (input.userLang === "hinglish") lines.push("", HINGLISH_PROMPT);

  return lines.join("\n");
}
