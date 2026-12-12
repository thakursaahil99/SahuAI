import { cosine, type EmbeddingProvider } from "@/lib/llm/embeddings";

/**
 * Picks the passages most relevant to the question (build prompt §4.2: embed →
 * top 6 by cosine similarity). If the embedding model is unavailable we fall
 * back to simple word overlap, so search still works (a bit less precisely).
 */

export interface Candidate {
  /** Index of the page/source this passage came from. */
  source: number;
  text: string;
}

export interface Ranked extends Candidate {
  score: number;
}

export interface RankOptions {
  topK: number;
  /** Don't let one long page take every slot. */
  maxPerSource: number;
}

function pick(scored: Ranked[], opts: RankOptions): Ranked[] {
  const perSource = new Map<number, number>();
  const out: Ranked[] = [];
  for (const c of [...scored].sort((a, b) => b.score - a.score)) {
    const n = perSource.get(c.source) ?? 0;
    if (n >= opts.maxPerSource) continue;
    perSource.set(c.source, n + 1);
    out.push(c);
    if (out.length >= opts.topK) break;
  }
  return out;
}

const tokenize = (s: string) =>
  s
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1);

/** Lexical fallback: share of query words found in the passage, lightly length-normalised. */
export function lexicalScore(query: string, text: string): number {
  const q = new Set(tokenize(query));
  if (!q.size) return 0;
  const words = tokenize(text);
  const present = new Set(words.filter((w) => q.has(w)));
  return present.size / q.size + Math.min(words.length, 400) / 40_000;
}

export async function rankPassages(
  question: string,
  candidates: Candidate[],
  embedder: EmbeddingProvider | null,
  opts: RankOptions,
  signal?: AbortSignal,
  onEmbedError?: (err: unknown) => void,
): Promise<Ranked[]> {
  if (candidates.length === 0) return [];
  if (embedder) {
    try {
      const [q] = await embedder.embed([question], "query", signal);
      const docs = await embedder.embed(
        candidates.map((c) => c.text.slice(0, 1500)),
        "document",
        signal,
      );
      return pick(
        candidates.map((c, i) => ({ ...c, score: cosine(q!, docs[i]!) })),
        opts,
      );
    } catch (err) {
      if (signal?.aborted) throw err;
      onEmbedError?.(err);
    }
  }
  return pick(
    candidates.map((c) => ({ ...c, score: lexicalScore(question, c.text) })),
    opts,
  );
}
