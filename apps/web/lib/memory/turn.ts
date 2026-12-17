import type { User } from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";
import type { EmbeddingProvider } from "@/lib/llm/embeddings";
import { parseRememberCommand } from "./extract";
import { pickRelevantMemories } from "./recall";
import { addMemory, listMemories } from "./repo";

/**
 * Per chat turn: if the new message says "yaad rakhna …", save that fact; then return the saved
 * facts for the system prompt — all of them when there are few, otherwise the ones most related
 * to this message (Phase 16, embeddings). Nothing at all happens when memory is off in Settings.
 */
export async function prepareMemories(
  db: Db,
  user: Pick<User, "id" | "settings">,
  newMessage: string | null,
  recall?: { embedder: EmbeddingProvider; query: string; signal?: AbortSignal },
): Promise<string[]> {
  if (user.settings?.memory === false) return [];
  const fact = newMessage ? parseRememberCommand(newMessage) : null;
  if (fact) await addMemory(db, user.id, fact);
  const all = await listMemories(db, user.id);
  const picked = recall ? await pickRelevantMemories(db, recall.embedder, user.id, all, recall.query, undefined, recall.signal) : all;
  return picked.map((m) => m.content);
}
