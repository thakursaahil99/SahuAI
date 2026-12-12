import type { Db } from "@/lib/db/types";
import { EMBEDDING_DIMENSIONS } from "@/lib/db/schema";
import type { EmbeddingProvider } from "@/lib/llm/embeddings";
import { isLLMError } from "@/lib/llm/types";
import { chunkPages, embeddingText } from "./chunk";
import { DocumentRejectedError, parseDocument } from "./parse";
import { markDocumentFailed, saveChunks, type EmbeddedChunk } from "./repo";
import type { FileStore } from "./storage";

/**
 * Document processing (build prompt §4.3): parse → chunk → embed → store.
 * Runs in the background after upload; the UI polls the document's status.
 */

export interface IngestDeps {
  db: Db;
  store: FileStore;
  embedder: EmbeddingProvider;
  logError?: (err: unknown) => void;
  /** Chunks per embedding request. */
  embedBatch?: number;
}

export interface IngestJob {
  id: string;
  userId: string;
  filename: string;
}

/** Turns any failure into a short Hinglish reason for the document list. */
export function ingestErrorMessage(err: unknown): string {
  if (err instanceof DocumentRejectedError) return err.message;
  if (isLLMError(err)) {
    if (err.code === "model_missing") return "The embedding model (nomic-embed-text) isn't installed — the admin needs to run 'ollama pull nomic-embed-text'.";
    if (err.code === "unreachable") return "Can't reach the model server (Ollama) — please upload again in a little while.";
  }
  if ((err as { code?: string })?.code === "ENOENT") return "The uploaded file wasn't found on the server — please upload it again.";
  return "Something went wrong while processing the document — try uploading it again.";
}

export async function processDocument(deps: IngestDeps, job: IngestJob): Promise<"ready" | "failed" | "gone"> {
  try {
    const bytes = await deps.store.read(job.userId, job.id);
    const parsed = await parseDocument(job.filename, bytes);
    const pieces = chunkPages(parsed.pages);
    if (!pieces.length) throw new DocumentRejectedError("No text found in the file.");

    const batch = deps.embedBatch ?? 16;
    const rows: EmbeddedChunk[] = [];
    for (let i = 0; i < pieces.length; i += batch) {
      const slice = pieces.slice(i, i + batch);
      const vectors = await deps.embedder.embed(slice.map(embeddingText), "document");
      vectors.forEach((embedding, j) => {
        if (embedding.length !== EMBEDDING_DIMENSIONS) {
          throw new Error(`embedding has ${embedding.length} dims, expected ${EMBEDDING_DIMENSIONS} (OLLAMA_EMBED_MODEL changed?)`);
        }
        rows.push({ ...slice[j]!, embedding });
      });
    }

    const saved = await saveChunks(deps.db, job, rows, parsed.pageCount);
    return saved ? "ready" : "gone";
  } catch (err) {
    if (!(err instanceof DocumentRejectedError)) deps.logError?.(err);
    await markDocumentFailed(deps.db, job, ingestErrorMessage(err)).catch((e: unknown) => deps.logError?.(e));
    return "failed";
  }
}

/**
 * One document at a time: embedding on CPU is heavy, and chat must stay responsive.
 * In-process (no Redis/queue service): if the server restarts, documents still marked
 * "processing" are queued again on startup (see instrumentation.ts).
 */
export class IngestQueue {
  private jobs: IngestJob[] = [];
  private queued = new Set<string>();
  private running: Promise<void> | null = null;

  constructor(private deps: () => IngestDeps) {}

  enqueue(job: IngestJob): void {
    if (this.queued.has(job.id)) return;
    this.queued.add(job.id);
    this.jobs.push(job);
    this.running ??= this.drain().finally(() => {
      this.running = null;
    });
  }

  /** Resolves when the queue is empty (tests). */
  async idle(): Promise<void> {
    while (this.running) await this.running;
  }

  get size(): number {
    return this.jobs.length;
  }

  private async drain(): Promise<void> {
    for (let job = this.jobs.shift(); job; job = this.jobs.shift()) {
      try {
        await processDocument(this.deps(), job);
      } finally {
        this.queued.delete(job.id);
      }
    }
  }
}
