import { z } from "zod";
import type { AgentStep, ChatSource, DocSource } from "./chat";

/** Conversation + message shapes for the sidebar and chat history APIs. */

export const MAX_TITLE_CHARS = 120;

export interface ConversationListItem {
  id: string;
  title: string;
  /** ISO timestamp of the last activity. */
  updatedAt: string;
}

export type Feedback = 1 | -1;

export interface StoredMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  feedback: Feedback | null;
  /** The user's own better version of this answer (Phase 18). */
  betterAnswer: string | null;
  stopped: boolean;
  tokensOut: number | null;
  latencyMs: number | null;
  /** Web sources cited in this answer (Phase 3). */
  sources: ChatSource[];
  /** Document passages this answer was based on (Phase 4). */
  docSources: DocSource[];
  /** Agent mode: what Sahu did for this answer (Phase 12). Empty for normal answers. */
  agentSteps: AgentStep[];
  /** 📷 Photos sent with a user message (Phase 14), as data URLs. */
  images: string[];
}

export const renameConversationSchema = z.object({
  title: z.string().trim().min(1, "Title is empty").max(MAX_TITLE_CHARS),
});

export const conversationSearchSchema = z.object({
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

export const feedbackSchema = z.object({
  /** 1 = 👍, -1 = 👎, 0 = remove feedback. */
  value: z.union([z.literal(1), z.literal(-1), z.literal(0)]),
  /** With 👎: how the answer should have been. "" removes it. */
  better: z.string().trim().max(8000).optional(),
});
