import type { UserMemory } from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";
import type { EmbeddingProvider } from "@/lib/llm/embeddings";
import { setMemoryEmbedding } from "./repo";

/** Up to this many facts go into the prompt as they are; above it only the most relevant ones. */
export const MEMORY_PROMPT_LIMIT = 8;

export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/**
 * Long-term memory recall (Phase 16): with many saved facts, a 4k context can't hold them all,
 * so pick the ones closest in meaning to the new message (embeddings), plus the newest fact.
 * Facts without a vector get one now (and keep it). On any embedding error: the newest facts.
 */
export async function pickRelevantMemories(
  db: Db,
  embedder: EmbeddingProvider,
  userId: string,
  all: UserMemory[],
  query: string,
  limit = MEMORY_PROMPT_LIMIT,
  signal?: AbortSignal,
): Promise<UserMemory[]> {
  if (all.length <= limit) return all;
  try {
    const missing = all.filter((m) => !m.embedding);
    const vectors = new Map(all.filter((m) => m.embedding).map((m) => [m.id, m.embedding!]));
    if (missing.length) {
      const made = await embedder.embed(missing.map((m) => m.content), "document", signal);
      missing.forEach((m, i) => {
        const v = made[i];
        if (!v) return;
        vectors.set(m.id, v);
        void setMemoryEmbedding(db, userId, m.id, v).catch(() => undefined);
      });
    }
    const [q] = await embedder.embed([query], "query", signal);
    if (!q) throw new Error("no query vector");
    const newest = all.at(-1)!;
    const ranked = all
      .filter((m) => m.id !== newest.id)
      .map((m) => ({ m, score: vectors.has(m.id) ? cosine(q, vectors.get(m.id)!) : -1 }))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit - 1)
      .map((r) => r.m);
    // Keep the saved order (oldest first) so the prompt reads naturally.
    const keep = new Set([...ranked, newest].map((m) => m.id));
    return all.filter((m) => keep.has(m.id));
  } catch {
    return all.slice(-limit);
  }
}
