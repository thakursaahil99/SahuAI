"use client";

import { AlertTriangle, ArrowLeft, BookOpen, FileText, Loader2, MessageSquare, Pencil, Plus, Trash2, Upload } from "lucide-react";
import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";
import { DOCUMENT_ACCEPT, formatBytes, type DocumentInfo, type KnowledgeBaseInfo } from "@sahu/shared";
import {
  listKnowledgeBases,
  moveDocument,
  precheckFile,
  removeDocument,
  removeKnowledgeBase,
  saveKnowledgeBase,
  uploadDocument,
  usePollProcessing,
} from "./client";

/** "all" = every file; otherwise a knowledge base id. */
type View = "all" | string;

export function DocumentsView({
  initialDocuments,
  initialKnowledgeBases,
  maxDocuments,
}: {
  initialDocuments: DocumentInfo[];
  initialKnowledgeBases: KnowledgeBaseInfo[];
  maxDocuments: number;
}) {
  const [docs, setDocs] = useState(initialDocuments);
  const [kbs, setKbs] = useState(initialKnowledgeBases);
  const [view, setView] = useState<View>("all");
  const [uploading, setUploading] = useState(0);
  const [toast, setToast] = useState<{ text: string; error?: boolean } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const notify = (text: string, error = false) => {
    setToast({ text, error });
    setTimeout(() => setToast(null), error ? 5000 : 2500);
  };
  const fail = (err: unknown) => notify(err instanceof Error ? err.message : "Something went wrong", true);
  const refreshKbs = () => listKnowledgeBases().then(setKbs).catch(() => undefined);

  usePollProcessing(docs, (id, doc) => {
    setDocs((list) => (doc ? list.map((d) => (d.id === id ? doc : d)) : list.filter((d) => d.id !== id)));
    if (doc?.status === "failed") notify(`${doc.filename}: ${doc.error ?? "couldn't read it"}`, true);
  });

  const kb = view === "all" ? null : (kbs.find((k) => k.id === view) ?? null);
  const shown = kb ? docs.filter((d) => d.knowledgeBaseId === kb.id) : docs;

  const upload = async (files: File[]) => {
    if (!kb) return;
    for (const file of files) {
      const problem = precheckFile(file);
      if (problem) {
        notify(problem, true);
        continue;
      }
      setUploading((n) => n + 1);
      try {
        const doc = await uploadDocument(file, { knowledgeBaseId: kb.id });
        setDocs((list) => [doc, ...list]);
      } catch (err) {
        fail(err);
      } finally {
        setUploading((n) => n - 1);
      }
    }
    void refreshKbs();
  };

  const createKb = async () => {
    const name = window.prompt("Name for the new knowledge base? (e.g. Office policies, Semester 5 notes)")?.trim();
    if (!name) return;
    try {
      await saveKnowledgeBase({ name });
      const list = await listKnowledgeBases();
      setKbs(list);
      const created = list.find((k) => k.name === name);
      if (created) setView(created.id);
      notify("Knowledge base created ✅");
    } catch (err) {
      fail(err);
    }
  };

  const renameKb = async (k: KnowledgeBaseInfo) => {
    const name = window.prompt("New name:", k.name)?.trim();
    if (!name || name === k.name) return;
    try {
      await saveKnowledgeBase({ name }, k.id);
      setKbs((list) => list.map((x) => (x.id === k.id ? { ...x, name } : x)));
    } catch (err) {
      fail(err);
    }
  };

  const deleteKb = async (k: KnowledgeBaseInfo) => {
    if (!window.confirm(`"${k.name}" and its ${k.documents} files will be deleted forever. Are you sure?`)) return;
    try {
      await removeKnowledgeBase(k.id);
      setKbs((list) => list.filter((x) => x.id !== k.id));
      setDocs((list) => list.filter((d) => d.knowledgeBaseId !== k.id));
      setView("all");
      notify("Deleted");
    } catch (err) {
      fail(err);
    }
  };

  const deleteDoc = async (d: DocumentInfo) => {
    if (!window.confirm(`Delete "${d.filename}"?`)) return;
    try {
      await removeDocument(d.id);
      setDocs((list) => list.filter((x) => x.id !== d.id));
      void refreshKbs();
    } catch (err) {
      fail(err);
    }
  };

  const move = async (d: DocumentInfo, to: string | null) => {
    try {
      const doc = await moveDocument(d.id, to);
      setDocs((list) => list.map((x) => (x.id === d.id ? doc : x)));
      void refreshKbs();
    } catch (err) {
      fail(err);
    }
  };

  return (
    <div className="min-h-dvh pb-12">
      <header className="mx-auto flex max-w-3xl items-center gap-3 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-4">
        <Link href="/chat" aria-label="Back to chat" className="rounded-full p-2 text-muted hover:text-ink">
          <ArrowLeft className="size-5" aria-hidden />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold">Documents</h1>
          <p className="text-xs text-muted">
            {docs.length}/{maxDocuments} files · everything stays on this server and never leaves it
          </p>
        </div>
      </header>

      <main className="mx-auto flex max-w-3xl flex-col gap-4 px-4">
        <div role="tablist" aria-label="Knowledge bases" className="flex gap-2 overflow-x-auto pb-1">
          <Tab active={view === "all"} onClick={() => setView("all")}>
            <FileText className="size-4" aria-hidden /> All files ({docs.length})
          </Tab>
          {kbs.map((k) => (
            <Tab key={k.id} active={view === k.id} onClick={() => setView(k.id)}>
              <BookOpen className="size-4" aria-hidden /> {k.name} ({k.documents})
            </Tab>
          ))}
          <button
            type="button"
            onClick={() => void createKb()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm text-primary-2 ring-1 ring-primary-2/40 hover:bg-primary-2/10"
          >
            <Plus className="size-4" aria-hidden /> New knowledge base
          </button>
        </div>

        {kb ? (
          <section className="flex flex-wrap items-center gap-2 rounded-2xl border border-white/10 bg-panel p-3">
            <p className="min-w-0 flex-1 text-sm text-muted">
              In a chat, pick &ldquo;{kb.name}&rdquo; under <span className="text-ink">📚 Knowledge</span> and Sahu will
              answer from these files (with page numbers).
            </p>
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              disabled={uploading > 0 || docs.length >= maxDocuments}
              className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-br from-primary to-primary-2 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
            >
              {uploading > 0 ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Upload className="size-4" aria-hidden />}
              {uploading > 0 ? "Uploading…" : "Upload files"}
            </button>
            <IconButton label="Rename" onClick={() => void renameKb(kb)}>
              <Pencil className="size-4" aria-hidden />
            </IconButton>
            <IconButton label="Delete knowledge base" danger onClick={() => void deleteKb(kb)}>
              <Trash2 className="size-4" aria-hidden />
            </IconButton>
            <input
              ref={fileInput}
              type="file"
              multiple
              accept={DOCUMENT_ACCEPT}
              className="hidden"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = "";
                if (files.length) void upload(files);
              }}
            />
          </section>
        ) : (
          <p className="text-sm text-muted">
            Attach a file in a chat with 📎, or create a knowledge base and add files to it (PDF, DOCX, TXT, MD, CSV · up to 20 MB). Sahu's
            answers say which file and page each point came from.
          </p>
        )}

        {shown.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-white/15 px-4 py-10 text-center text-sm text-muted">
            {kb ? "No files in this knowledge base yet." : "No files yet."}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {shown.map((d) => (
              <DocumentRow key={d.id} doc={d} kbs={kbs} onDelete={() => void deleteDoc(d)} onMove={(to) => void move(d, to)} />
            ))}
          </ul>
        )}
      </main>

      {toast && (
        <div className="fixed inset-x-0 bottom-6 z-50 flex justify-center px-4" role="status" aria-live="polite">
          <p
            className={`max-w-lg rounded-2xl border px-4 py-2 text-sm shadow-lg backdrop-blur ${
              toast.error ? "border-fail/40 bg-fail/15" : "border-white/10 bg-panel"
            }`}
          >
            {toast.text}
          </p>
        </div>
      )}
    </div>
  );
}

function DocumentRow({
  doc: d,
  kbs,
  onDelete,
  onMove,
}: {
  doc: DocumentInfo;
  kbs: KnowledgeBaseInfo[];
  onDelete: () => void;
  onMove: (knowledgeBaseId: string | null) => void;
}) {
  const details =
    d.status === "processing"
      ? "Reading…"
      : d.status === "failed"
        ? (d.error ?? "Couldn't read it")
        : [formatBytes(d.size), d.pages ? `${d.pages} pages` : null, `${d.chunks} hisse`].filter(Boolean).join(" · ");

  return (
    <li className="flex flex-wrap items-center gap-3 rounded-2xl border border-white/10 bg-panel px-3 py-2.5">
      {d.status === "processing" ? (
        <Loader2 className="size-5 shrink-0 animate-spin text-primary-2" aria-hidden />
      ) : d.status === "failed" ? (
        <AlertTriangle className="size-5 shrink-0 text-fail" aria-hidden />
      ) : (
        <FileText className="size-5 shrink-0 text-primary-2" aria-hidden />
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium" title={d.filename}>
          {d.filename}
        </p>
        <p className={`text-xs ${d.status === "failed" ? "text-fail" : "text-muted"}`}>
          {details}
          {d.conversationId && (
            <>
              {" · "}
              <Link href={`/chat/${d.conversationId}`} className="inline-flex items-center gap-1 text-primary-2 hover:underline">
                <MessageSquare className="size-3" aria-hidden /> chat
              </Link>
            </>
          )}
        </p>
      </div>
      <label className="sr-only" htmlFor={`kb-${d.id}`}>
        Knowledge base
      </label>
      <select
        id={`kb-${d.id}`}
        value={d.knowledgeBaseId ?? ""}
        onChange={(e) => onMove(e.target.value || null)}
        className="max-w-[11rem] rounded-xl border border-white/10 bg-transparent px-2 py-1 text-xs text-muted"
      >
        <option value="">{d.conversationId ? "Only in its chat" : "Not in a KB"}</option>
        {kbs.map((k) => (
          <option key={k.id} value={k.id}>
            📚 {k.name}
          </option>
        ))}
      </select>
      <IconButton label={`Delete ${d.filename}`} danger onClick={onDelete}>
        <Trash2 className="size-4" aria-hidden />
      </IconButton>
    </li>
  );
}

function Tab({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm ring-1 transition-colors ${
        active ? "bg-primary/15 text-ink ring-primary/50" : "text-muted ring-white/10 hover:text-ink"
      }`}
    >
      {children}
    </button>
  );
}

function IconButton({
  label,
  danger,
  onClick,
  children,
}: {
  label: string;
  danger?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={`rounded-lg p-2 text-muted hover:bg-white/5 ${danger ? "hover:text-fail" : "hover:text-ink"}`}
    >
      {children}
    </button>
  );
}
