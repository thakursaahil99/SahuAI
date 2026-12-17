import { z } from "zod";

/**
 * POST /api/chat contract (build prompt §7). Shared by the API route and the UI
 * so both sides validate and type the same shapes.
 */

export const MAX_MESSAGE_CHARS = 4000;

/**
 * send = append a new user message;
 * regenerate = drop everything after the last user message and answer it again (`message` is ignored);
 * edit = replace the last user message with `message`, drop what came after, answer again.
 */
export const chatActionSchema = z.enum(["send", "regenerate", "edit"]);
export type ChatAction = z.infer<typeof chatActionSchema>;

/** 🌐 Search toggle: auto = Sahu decides per message; on = always; off = never. */
export const searchModeSchema = z.enum(["auto", "on", "off"]);
export type SearchMode = z.infer<typeof searchModeSchema>;

export const chatRequestSchema = z.object({
  conversationId: z.uuid().nullable().default(null),
  message: z
    .string()
    .trim()
    .min(1, "Message is empty")
    .max(MAX_MESSAGE_CHARS, `Message is longer than ${MAX_MESSAGE_CHARS} characters`),
  search: searchModeSchema.default("auto"),
  deepThink: z.boolean().default(false),
  /** Spoken conversation (📞 voice call, Phase 15): short answers without tables, code or lists. */
  voice: z.boolean().default(false),
  /** 🤖 Agent mode (Phase 12): the model may use tools (search, read pages, calculator, …) over several steps. */
  agent: z.boolean().default(false),
  /** Documents to use for this message (Phase 4). Ones attached to the chat are used automatically. */
  documentIds: z.array(z.uuid()).max(20).default([]),
  /** @mentioned library files: read for this message only, never attached to the chat. */
  mentionedDocumentIds: z.array(z.uuid()).max(20).default([]),
  /** Knowledge bases to search for this message (Phase 4). */
  knowledgeBaseIds: z.array(z.uuid()).max(5).default([]),
  /** 🤖 Custom Sahu Agent to talk to (Phase 16). Only used when starting a new chat; the chat remembers it. */
  agentId: z.uuid().nullable().default(null),
  /** 📷 Photos for this message (Phase 14): shrunk in the browser, data:image/jpeg|png|webp;base64 URLs. */
  images: z.array(z.string().max(2_100_000)).max(3).default([]),
  action: chatActionSchema.default("send"),
});

export type ChatRequestInput = z.input<typeof chatRequestSchema>;
export type ChatRequest = z.output<typeof chatRequestSchema>;

// ───────────────────────── SSE events ─────────────────────────

export type ChatStatusStep = "queued" | "searching" | "reading" | "documents" | "thinking";

export interface ChatSource {
  n: number;
  title: string;
  url: string;
  domain: string;
}

/**
 * A passage from the user's own uploaded document that the answer may cite
 * (Phase 4). The model cites it in text as [Doc: filename, p.X].
 */
export interface DocSource {
  n: number;
  documentId: string;
  filename: string;
  /** 1-based page for PDFs; null for DOCX / TXT / MD. */
  page: number | null;
}

/** How the model should cite a document passage: "[Doc: report.pdf, p.3]" / "[Doc: notes.md]". */
export function docCitation(filename: string, page: number | null): string {
  return page ? `[Doc: ${filename}, p.${page}]` : `[Doc: ${filename}]`;
}

// ───────────────────────── agent mode (Phase 12) ─────────────────────────

export type AgentToolName =
  | "web_search"
  | "read_url"
  | "calculator"
  | "datetime"
  | "search_my_docs"
  | "remember"
  | "recall"
  | "create_file"
  | "run_python";

/** A built-in tool, or one from an MCP server (Phase 17): mcp__<server>__<tool>. */
export type AgentStepTool = AgentToolName | `mcp__${string}`;

export const AGENT_TOOL_ICONS: Record<AgentToolName, string> = {
  web_search: "🔎",
  read_url: "📖",
  calculator: "🧮",
  datetime: "🕒",
  search_my_docs: "📄",
  remember: "💾",
  recall: "🧠",
  create_file: "📝",
  run_python: "🐍",
};

/** A file made by a tool: create_file text, run_python output or a chart (kept small). */
export interface AgentFile {
  name: string;
  mime: string;
  /** Text, or base64 when `encoding` is "base64" (chart PNGs). */
  content: string;
  encoding?: "base64";
  /** A chart to show under the steps (matplotlib figure), not just a download. */
  inline?: boolean;
}

/** One step of "What Sahu did". Sent as it starts ("running") and again when it ends. */
export interface AgentStep {
  /** 1-based, stable across the running → done/failed updates. */
  n: number;
  tool: AgentStepTool;
  label: string;
  status: "running" | "done" | "failed";
  /** Files and charts this step made. */
  files?: AgentFile[];
}

export interface ChatEventMap {
  /** `userMessageId` = the saved user message; `messageId` = the assistant answer being generated. */
  meta: { conversationId: string; userMessageId: string; messageId: string; model: string };
  /** `position` is set for "queued" (1 = next in line); `count` for "reading". */
  status: { step: ChatStatusStep; position?: number; count?: number };
  sources: ChatSource[];
  /** Document passages given to the model for this answer (Phase 4). */
  documents: DocSource[];
  token: { t: string };
  /** Guardrails (Phase 18): show this text instead of what was streamed so far. */
  replace: { text: string };
  /** Agent mode: a tool step started or finished (same `n` = update of that step). */
  step: AgentStep;
  done: { tokensIn: number; tokensOut: number; latencyMs: number };
  /** Friendly Hinglish message, safe to show to the user. */
  error: { message: string };
  /** Auto-generated conversation title, sent after `done` on the first exchange. */
  title: { conversationId: string; title: string };
}

export type ChatEventName = keyof ChatEventMap;

export type ChatEvent = {
  [K in ChatEventName]: { event: K; data: ChatEventMap[K] };
}[ChatEventName];

const EVENT_NAMES: ReadonlySet<string> = new Set<ChatEventName>([
  "meta",
  "status",
  "sources",
  "documents",
  "token",
  "replace",
  "step",
  "done",
  "error",
  "title",
]);

/** Turns a raw SSE (event, data) pair into a typed ChatEvent; null if unknown or malformed. */
export function toChatEvent(event: string, data: string): ChatEvent | null {
  if (!EVENT_NAMES.has(event)) return null;
  try {
    return { event, data: JSON.parse(data) } as ChatEvent;
  } catch {
    return null;
  }
}
