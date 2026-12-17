import { z } from "zod";

/** Documents + knowledge bases (build prompt §4.3, Phase 4). Shared by the API and the UI. */

/** §4.3: max 20 MB per file. */
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

/** File types we accept. The server also checks the file's magic bytes, not just the name. */
export const DOCUMENT_TYPES = {
  pdf: { mime: "application/pdf", label: "PDF" },
  docx: { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", label: "Word" },
  txt: { mime: "text/plain", label: "Text" },
  md: { mime: "text/markdown", label: "Markdown" },
  /** Phase 12: searchable as text, and readable as a real table by 🐍 run_python (/data/<file>). */
  csv: { mime: "text/csv", label: "CSV" },
} as const;

export type DocumentKind = keyof typeof DOCUMENT_TYPES;

/** For <input type="file" accept=…>. */
export const DOCUMENT_ACCEPT = ".pdf,.docx,.txt,.md,.markdown,.csv";

export type DocumentStatus = "processing" | "ready" | "failed";

export interface DocumentInfo {
  id: string;
  filename: string;
  mime: string;
  size: number;
  status: DocumentStatus;
  /** Friendly Hinglish reason when status = failed. */
  error: string | null;
  /** PDF page count (null for other types or before processing). */
  pages: number | null;
  chunks: number;
  conversationId: string | null;
  knowledgeBaseId: string | null;
  /** ISO timestamp. */
  createdAt: string;
}

export interface KnowledgeBaseInfo {
  id: string;
  name: string;
  description: string | null;
  documents: number;
  createdAt: string;
}

export const knowledgeBaseSchema = z.object({
  name: z.string().trim().min(1, "Name is empty").max(80),
  description: z.string().trim().max(500).nullable().default(null),
});

export const knowledgeBasePatchSchema = knowledgeBaseSchema.partial();

export const documentListSchema = z.object({
  conversationId: z.uuid().optional(),
  knowledgeBaseId: z.uuid().optional(),
});

/** Move a document into / out of a knowledge base. */
export const documentPatchSchema = z.object({
  knowledgeBaseId: z.uuid().nullable(),
});

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
