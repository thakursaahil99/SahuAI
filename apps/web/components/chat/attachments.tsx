"use client";

import { AlertTriangle, BookOpen, Check, FileText, Loader2, Paperclip, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { DOCUMENT_ACCEPT, formatBytes, type DocumentInfo, type KnowledgeBaseInfo } from "@sahu/shared";
import {
  listDocuments,
  listKnowledgeBases,
  precheckFile,
  removeDocument,
  uploadDocument,
  usePollProcessing,
} from "@/components/documents/client";

/** One chip above the composer: a file on its way up, being read, ready, or failed. */
export interface Attachment {
  key: string;
  filename: string;
  size: number;
  status: "uploading" | DocumentInfo["status"];
  error?: string | null;
  /** Set once the server has the file. */
  id?: string;
  pages?: number | null;
}

function fromDoc(d: DocumentInfo): Attachment {
  return { key: d.id, id: d.id, filename: d.filename, size: d.size, status: d.status, error: d.error, pages: d.pages };
}

let seq = 0;

/** Documents attached to this chat + the knowledge bases picked for it (Phase 4). */
export function useAttachments(conversationId: string | null) {
  const [items, setItems] = useState<Attachment[]>([]);
  const [knowledgeBaseIds, setKnowledgeBaseIds] = useState<string[]>([]);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  // An existing chat: show the files already attached to it.
  useEffect(() => {
    if (!conversationId) return;
    let cancelled = false;
    listDocuments({ conversationId })
      .then((docs) => !cancelled && setItems(docs.map(fromDoc)))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [conversationId]);

  const update = useCallback((key: string, fn: (a: Attachment) => Attachment | null) => {
    setItems((list) => list.flatMap((a) => (a.key === key ? (fn(a) ?? []) : [a])));
  }, []);

  usePollProcessing(
    items.flatMap((a) => (a.id ? [{ id: a.id, status: a.status === "uploading" ? "ready" : a.status }] : [])),
    (id, doc) => update(id, () => (doc ? fromDoc(doc) : null)),
  );

  /** Uploads files; `chatId` = the conversation they belong to, when it exists already. */
  const add = useCallback(
    (files: File[], chatId: string | null) => {
      for (const file of files) {
        const key = `local-${++seq}`;
        const problem = precheckFile(file);
        setItems((list) => [
          ...list,
          { key, filename: file.name, size: file.size, status: problem ? "failed" : "uploading", error: problem },
        ]);
        if (problem) continue;
        uploadDocument(file, { conversationId: chatId })
          .then((doc) => update(key, () => ({ ...fromDoc(doc), key: doc.id })))
          .catch((err: unknown) =>
            update(key, (a) => ({
              ...a,
              status: "failed",
              error: err instanceof Error ? err.message : "Upload failed",
            })),
          );
      }
    },
    [update],
  );

  /** Takes a file off this chat. Files already on the server are deleted there too. */
  const remove = useCallback(
    (key: string) => {
      const item = itemsRef.current.find((a) => a.key === key);
      update(key, () => null);
      if (item?.id) void removeDocument(item.id).catch(() => undefined);
    },
    [update],
  );

  const reset = useCallback(() => {
    setItems([]);
    setKnowledgeBaseIds([]);
  }, []);

  const busy = items.some((a) => a.status === "uploading" || a.status === "processing");
  return {
    items,
    add,
    remove,
    reset,
    knowledgeBaseIds,
    setKnowledgeBaseIds,
    /** Server ids of the files the next question may use. */
    documentIds: items.flatMap((a) => (a.id && a.status === "ready" ? [a.id] : [])),
    /** Why sending should wait, if it should. */
    blockedReason: busy ? "Files are still being read… please wait" : null,
  };
}

export function AttachmentChips({ items, onRemove }: { items: Attachment[]; onRemove: (key: string) => void }) {
  if (!items.length) return null;
  return (
    <ul className="flex flex-wrap gap-2 px-2 pt-1 pb-2" aria-label="Attached files">
      {items.map((a) => (
        <li
          key={a.key}
          title={a.error ?? undefined}
          className={`flex max-w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-xs ring-1 ${
            a.status === "failed" ? "bg-fail/10 text-fail ring-fail/40" : "bg-white/5 text-ink ring-white/10"
          }`}
        >
          {a.status === "uploading" || a.status === "processing" ? (
            <Loader2 className="size-4 shrink-0 animate-spin text-primary-2" aria-hidden />
          ) : a.status === "failed" ? (
            <AlertTriangle className="size-4 shrink-0" aria-hidden />
          ) : (
            <FileText className="size-4 shrink-0 text-primary-2" aria-hidden />
          )}
          <span className="min-w-0">
            <span className="block max-w-[14rem] truncate font-medium">{a.filename}</span>
            <span className={a.status === "failed" ? "line-clamp-2" : "text-muted"}>
              {a.status === "uploading"
                ? "Uploading…"
                : a.status === "processing"
                  ? "Reading…"
                  : a.status === "failed"
                    ? (a.error ?? "Couldn't read it")
                    : [formatBytes(a.size), a.pages ? `${a.pages} pages` : null].filter(Boolean).join(" · ")}
            </span>
          </span>
          <button
            type="button"
            onClick={() => onRemove(a.key)}
            aria-label={`${a.filename} hatao`}
            className="rounded-full p-0.5 text-muted hover:bg-white/10 hover:text-ink"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** 📎 button: opens the file picker. */
export function AttachButton({ onFiles, disabled }: { onFiles: (files: File[]) => void; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => input.current?.click()}
        title="Attach a PDF, DOCX, TXT, MD or CSV file (up to 20 MB)"
        aria-label="Attach file"
        className="grid size-8 place-items-center rounded-full text-muted ring-1 ring-white/10 transition-colors hover:text-ink disabled:opacity-40"
      >
        <Paperclip className="size-4" aria-hidden />
      </button>
      <input
        ref={input}
        type="file"
        multiple
        accept={DOCUMENT_ACCEPT}
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </>
  );
}

/** 📚 picker: which knowledge bases this chat may search. */
export function KnowledgeBasePicker({ selected, onChange }: { selected: string[]; onChange: (ids: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const [kbs, setKbs] = useState<KnowledgeBaseInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    listKnowledgeBases()
      .then((list) => {
        setKbs(list);
        setError(null);
        // Forget picks that were deleted meanwhile.
        const alive = new Set(list.map((k) => k.id));
        if (selected.some((id) => !alive.has(id))) onChange(selected.filter((id) => alive.has(id)));
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Couldn't load"));
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload only when opened
  }, [open]);

  const toggle = (id: string) =>
    onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id].slice(-5));

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((v) => !v)}
        title="Answer from your knowledge bases"
        className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm ring-1 transition-colors ${
          selected.length ? "bg-primary/15 text-primary ring-primary/50" : "text-muted ring-white/10 hover:text-ink"
        }`}
      >
        <BookOpen className="size-4" aria-hidden />
        {selected.length ? `Knowledge (${selected.length})` : "Knowledge"}
      </button>
      {open && (
        <div className="absolute bottom-full left-0 z-20 mb-2 w-72 rounded-2xl border border-white/10 bg-panel p-2 shadow-2xl shadow-black/50">
          <p className="px-2 pt-1 pb-2 text-xs text-muted">Which knowledge bases should this chat search? (max 5)</p>
          {error ? (
            <p className="px-2 py-2 text-sm text-fail">{error}</p>
          ) : kbs === null ? (
            <p className="px-2 py-2 text-sm text-muted">Loading…</p>
          ) : kbs.length === 0 ? (
            <p className="px-2 py-2 text-sm text-muted">No knowledge bases yet.</p>
          ) : (
            <ul className="max-h-64 overflow-y-auto">
              {kbs.map((kb) => {
                const on = selected.includes(kb.id);
                return (
                  <li key={kb.id}>
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={on}
                      onClick={() => toggle(kb.id)}
                      className="flex w-full items-center gap-2 rounded-xl px-2 py-2 text-left text-sm hover:bg-white/5"
                    >
                      <span
                        className={`grid size-4 shrink-0 place-items-center rounded ring-1 ${on ? "bg-primary text-white ring-primary" : "ring-white/30"}`}
                      >
                        {on && <Check className="size-3" aria-hidden />}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{kb.name}</span>
                      <span className="text-xs text-muted">{kb.documents} files</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <Link href="/documents" className="mt-1 block rounded-xl px-2 py-2 text-sm text-primary-2 hover:bg-white/5">
            Manage documents and knowledge bases →
          </Link>
        </div>
      )}
    </div>
  );
}
