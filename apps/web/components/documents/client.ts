"use client";

import { useEffect, useRef } from "react";
import { MAX_UPLOAD_BYTES, formatBytes, type DocumentInfo, type KnowledgeBaseInfo } from "@sahu/shared";
import { apiFetch, errorMessage } from "@/components/chat/api-fetch";

/** Browser-side calls for documents and knowledge bases (Phase 4). The server re-checks everything. */

const OK_EXT = /\.(pdf|docx|txt|md|markdown|csv)$/i;

/** Quick checks before uploading, so the user hears about a wrong file at once. Returns an error or null. */
export function precheckFile(file: File): string | null {
  if (!OK_EXT.test(file.name)) return `"${file.name}": only PDF, DOCX, TXT, MD or CSV files are supported.`;
  if (file.size === 0) return `"${file.name}" is empty.`;
  if (file.size > MAX_UPLOAD_BYTES)
    return `"${file.name}" is ${formatBytes(file.size)}; the limit is ${formatBytes(MAX_UPLOAD_BYTES)}.`;
  return null;
}

export async function uploadDocument(
  file: File,
  target: { conversationId?: string | null; knowledgeBaseId?: string | null } = {},
): Promise<DocumentInfo> {
  const form = new FormData();
  form.append("file", file);
  if (target.conversationId) form.append("conversationId", target.conversationId);
  if (target.knowledgeBaseId) form.append("knowledgeBaseId", target.knowledgeBaseId);
  const res = await apiFetch("/api/documents", { method: "POST", body: form });
  if (!res.ok) throw new Error(await errorMessage(res));
  return ((await res.json()) as { document: DocumentInfo }).document;
}

export async function fetchDocument(id: string): Promise<DocumentInfo | null> {
  const res = await apiFetch(`/api/documents/${id}`, { cache: "no-store" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(await errorMessage(res));
  return ((await res.json()) as { document: DocumentInfo }).document;
}

export async function listDocuments(filter: { conversationId?: string; knowledgeBaseId?: string } = {}): Promise<DocumentInfo[]> {
  const q = new URLSearchParams(Object.entries(filter).filter((e): e is [string, string] => !!e[1])).toString();
  const res = await apiFetch(`/api/documents${q ? `?${q}` : ""}`, { cache: "no-store" });
  if (!res.ok) throw new Error(await errorMessage(res));
  return ((await res.json()) as { documents: DocumentInfo[] }).documents;
}

export async function removeDocument(id: string): Promise<void> {
  const res = await apiFetch(`/api/documents/${id}`, { method: "DELETE" });
  if (!res.ok && res.status !== 404) throw new Error(await errorMessage(res));
}

export async function moveDocument(id: string, knowledgeBaseId: string | null): Promise<DocumentInfo> {
  const res = await apiFetch(`/api/documents/${id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ knowledgeBaseId }),
  });
  if (!res.ok) throw new Error(await errorMessage(res));
  return ((await res.json()) as { document: DocumentInfo }).document;
}

export async function listKnowledgeBases(): Promise<KnowledgeBaseInfo[]> {
  const res = await apiFetch("/api/knowledge-bases", { cache: "no-store" });
  if (!res.ok) throw new Error(await errorMessage(res));
  return ((await res.json()) as { knowledgeBases: KnowledgeBaseInfo[] }).knowledgeBases;
}

export async function saveKnowledgeBase(
  input: { name: string; description?: string | null },
  id?: string,
): Promise<void> {
  const res = await apiFetch(id ? `/api/knowledge-bases/${id}` : "/api/knowledge-bases", {
    method: id ? "PATCH" : "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error(await errorMessage(res));
}

export async function removeKnowledgeBase(id: string): Promise<void> {
  const res = await apiFetch(`/api/knowledge-bases/${id}`, { method: "DELETE" });
  if (!res.ok && res.status !== 404) throw new Error(await errorMessage(res));
}

/**
 * While any listed document is still "processing", re-fetches those every 2 s and
 * hands back the fresh rows (null = deleted meanwhile). Stops by itself when none are left.
 */
export function usePollProcessing(
  docs: Pick<DocumentInfo, "id" | "status">[],
  onUpdate: (id: string, doc: DocumentInfo | null) => void,
): void {
  const cb = useRef(onUpdate);
  cb.current = onUpdate;
  const pending = docs.filter((d) => d.status === "processing").map((d) => d.id);
  const key = pending.join(",");

  useEffect(() => {
    if (!key) return;
    let stopped = false;
    const ids = key.split(",");
    const timer = window.setInterval(async () => {
      for (const id of ids) {
        const doc = await fetchDocument(id).catch(() => undefined);
        if (stopped) return;
        if (doc === undefined) continue; // network blip: try again next tick
        if (doc === null || doc.status !== "processing") cb.current(id, doc);
      }
    }, 2000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [key]);
}
