import { LLMError } from "./types";

/**
 * Text embeddings via OUR Ollama (`POST /api/embed`, nomic-embed-text, 768-dim).
 * Used to rerank web passages now (Phase 3) and for document RAG in Phase 4.
 *
 * nomic-embed-text is trained with task prefixes; using them noticeably
 * improves retrieval quality.
 */

export interface EmbeddingProvider {
  embed(texts: string[], kind: "query" | "document", signal?: AbortSignal): Promise<number[][]>;
}

export function createOllamaEmbedder(opts: {
  baseUrl: string;
  model: string;
  keepAlive: number | string;
  fetch?: typeof fetch;
  /** Inputs per request; keeps a single request from hogging a CPU box. */
  batchSize?: number;
  /**
   * Run the embedding model on the CPU (Ollama num_gpu: 0). nomic-embed-text is tiny and
   * fast on a CPU; keeping it off a small GPU leaves that memory to the chat model.
   */
  cpuOnly?: boolean;
}): EmbeddingProvider {
  const f = opts.fetch ?? fetch;
  const batch = opts.batchSize ?? 32;
  const prefix = (kind: "query" | "document") =>
    /nomic/i.test(opts.model) ? (kind === "query" ? "search_query: " : "search_document: ") : "";

  return {
    async embed(texts, kind, signal) {
      const out: number[][] = [];
      for (let i = 0; i < texts.length; i += batch) {
        const input = texts.slice(i, i + batch).map((t) => prefix(kind) + t);
        let res: Response;
        try {
          res = await f(`${opts.baseUrl}/api/embed`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              model: opts.model,
              input,
              keep_alive: opts.keepAlive,
              truncate: true,
              ...(opts.cpuOnly && { options: { num_gpu: 0 } }),
            }),
            signal,
          });
        } catch (err) {
          if (signal?.aborted) throw new LLMError("aborted", "Request aborted");
          throw new LLMError("unreachable", `Ollama embed unreachable: ${err instanceof Error ? err.message : err}`);
        }
        if (res.status === 404) throw new LLMError("model_missing", `Embedding model ${opts.model} not installed`);
        if (!res.ok) throw new LLMError("bad_response", `Ollama embed HTTP ${res.status}`);
        const body = (await res.json()) as { embeddings?: number[][] };
        if (!body.embeddings || body.embeddings.length !== input.length) {
          throw new LLMError("bad_response", "Ollama embed returned the wrong number of vectors");
        }
        out.push(...body.embeddings);
      }
      return out;
    },
  };
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}
