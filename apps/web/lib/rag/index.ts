import "server-only";
import path from "node:path";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { SlidingWindowLimiter } from "@/lib/ratelimit";
import { getEmbedder } from "@/lib/search";
import { IngestQueue } from "./ingest";
import { listProcessingDocuments } from "./repo";
import { createDiskStore, type FileStore } from "./storage";

/** Wires the RAG pieces to the real world: disk store, Postgres, Ollama embeddings. */

const g = globalThis as unknown as {
  __sahuFileStore?: FileStore;
  __sahuIngest?: IngestQueue;
  __sahuUploadLimiter?: SlidingWindowLimiter;
  __sahuRagRecovery?: Promise<void>;
};

export function getFileStore(): FileStore {
  g.__sahuFileStore ??= createDiskStore(path.resolve(process.cwd(), getEnv().UPLOAD_DIR));
  return g.__sahuFileStore;
}

export function getIngestQueue(): IngestQueue {
  // First use after a (re)start: re-queue documents a restart left half-processed.
  // Done lazily here instead of in instrumentation.ts, which Next also bundles for Edge.
  g.__sahuRagRecovery ??= recoverPendingDocuments().then(
    (n) => {
      if (n) console.log(`[rag] re-processing ${n} pending document(s)`);
    },
    (err: unknown) => console.warn("[rag] could not resume pending documents:", err instanceof Error ? err.message : err),
  );
  g.__sahuIngest ??= new IngestQueue(() => ({
    db: getDb(),
    store: getFileStore(),
    embedder: getEmbedder(),
    logError: (err) => console.error("[rag/ingest]", err),
  }));
  return g.__sahuIngest;
}

/** Uploads per user: 30 per hour (parsing + embedding is the most expensive thing a user can trigger). */
export function getUploadLimiter(): SlidingWindowLimiter {
  g.__sahuUploadLimiter ??= new SlidingWindowLimiter(30, 60 * 60 * 1000);
  return g.__sahuUploadLimiter;
}

/** Documents left "processing" by a restart go back into the queue. */
async function recoverPendingDocuments(): Promise<number> {
  const pending = await listProcessingDocuments(getDb());
  for (const job of pending) getIngestQueue().enqueue(job);
  return pending.length;
}
