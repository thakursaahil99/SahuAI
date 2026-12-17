"use client";

import { ArrowLeft, Bot, Code2, Eye, FileDiff, History, Languages, Loader2, Maximize2, MessageCircleQuestion, Minimize2, PenLine, RotateCcw, Save, Scissors, Send, Sparkles, Wrench, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch, errorMessage } from "@/components/chat/api-fetch";
import { CopyButton } from "@/components/chat/copy-button";
import { Markdown } from "@/components/chat/markdown";
import type { CanvasAction } from "@/lib/canvas/ai";
import { diffLines, diffStats } from "@/lib/canvas/diff";
import type { CanvasDto, CanvasVersionDto } from "@/lib/canvas/repo";

type Tab = "edit" | "preview" | "changes";

const ACTIONS: { action: CanvasAction; label: string; icon: typeof Sparkles }[] = [
  { action: "explain", label: "Explain", icon: MessageCircleQuestion },
  { action: "rewrite", label: "Rewrite", icon: PenLine },
  { action: "translate", label: "Translate", icon: Languages },
  { action: "shorten", label: "Shorten", icon: Scissors },
  { action: "fix", label: "Fix", icon: Wrench },
];

/** The HTML preview runs in a sandboxed iframe: scripts yes, same-origin/forms/popups/top navigation no, and no network. */
function previewDoc(html: string): string {
  const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; media-src data: blob:">`;
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => `${m}${csp}`) : `${csp}${html}`;
}

export function CanvasEditor({ id, onClose, compact = false }: { id: string; onClose?: () => void; compact?: boolean }) {
  const [canvas, setCanvas] = useState<CanvasDto | null>(null);
  const [viewN, setViewN] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [tab, setTab] = useState<Tab>("edit");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [explanation, setExplanation] = useState<string | null>(null);
  const [instruction, setInstruction] = useState("");
  const [selection, setSelection] = useState<{ start: number; end: number } | null>(null);
  const [wide, setWide] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);

  const load = useCallback(async () => {
    const res = await apiFetch(`/api/canvas/${id}`);
    if (!res.ok) return setError(await errorMessage(res));
    const { canvas } = (await res.json()) as { canvas: CanvasDto };
    setCanvas(canvas);
    const last = canvas.versions.at(-1)!;
    setViewN(last.n);
    setDraft(last.content);
    setTab(canvas.kind === "html" ? "preview" : "edit");
  }, [id]);

  useEffect(() => {
    setCanvas(null);
    setError(null);
    void load();
  }, [load]);

  const versions = canvas?.versions ?? [];
  const latest = versions.at(-1);
  const viewing: CanvasVersionDto | undefined = versions.find((v) => v.n === viewN) ?? latest;
  const isLatest = viewing?.n === latest?.n;
  const dirty = Boolean(viewing && isLatest && draft !== viewing.content);
  const previous = viewing ? versions.filter((v) => v.n < viewing.n).at(-1) : undefined;
  const diff = useMemo(() => (viewing ? diffLines(previous?.content ?? "", viewing.content) : []), [previous, viewing]);
  const stats = diffStats(diff);

  const addVersion = (v: CanvasVersionDto | null) => {
    if (!v || !canvas) return;
    setCanvas({ ...canvas, versions: [...canvas.versions, v] });
    setViewN(v.n);
    setDraft(v.content);
  };

  const save = async (content = draft, note?: string) => {
    if (!canvas) return;
    setBusy("save");
    setError(null);
    try {
      const res = await apiFetch(`/api/canvas/${canvas.id}/versions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content, note }),
      });
      if (!res.ok) throw new Error(await errorMessage(res));
      addVersion(((await res.json()) as { version: CanvasVersionDto | null }).version);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save");
    } finally {
      setBusy(null);
    }
  };

  const ask = async (opts: { action?: CanvasAction; instruction?: string }) => {
    if (!canvas || !viewing) return;
    if (dirty) await save();
    setBusy(opts.action ?? "ask");
    setError(null);
    setExplanation(null);
    try {
      const res = await apiFetch(`/api/canvas/${canvas.id}/ai`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...opts, selection: selection ?? undefined, baseVersion: isLatest ? undefined : viewing.n }),
      });
      if (!res.ok) throw new Error(await errorMessage(res));
      const out = (await res.json()) as { version?: CanvasVersionDto | null; explanation?: string; message?: string };
      if (out.explanation) setExplanation(out.explanation);
      else if (out.version) {
        addVersion(out.version);
        setSelection(null);
        setInstruction("");
      } else if (out.message) setExplanation(out.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sahu couldn't do that");
    } finally {
      setBusy(null);
    }
  };

  const onSelect = () => {
    const el = area.current;
    if (!el) return;
    setSelection(el.selectionEnd > el.selectionStart ? { start: el.selectionStart, end: el.selectionEnd } : null);
  };

  if (error && !canvas) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm text-fail">{error}</p>
        {onClose && (
          <button type="button" onClick={onClose} className="text-sm text-muted underline">
            Close
          </button>
        )}
      </div>
    );
  }
  if (!canvas || !viewing) {
    return (
      <div className="grid h-full place-items-center">
        <Loader2 className="size-6 animate-spin text-primary-2" aria-label="Loading canvas" />
      </div>
    );
  }

  const content = isLatest ? draft : viewing.content;
  const mono = canvas.kind !== "doc";

  return (
    <div className={`flex h-full flex-col ${wide && compact ? "fixed inset-0 z-50 bg-bg" : ""}`}>
      <header className="flex items-center gap-2 border-b border-white/10 px-3 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2">
        {onClose ? (
          <button type="button" onClick={onClose} aria-label="Close canvas" className="rounded-full p-1.5 text-muted hover:text-ink">
            <X className="size-5" aria-hidden />
          </button>
        ) : (
          <Link href="/canvas" aria-label="All canvases" className="rounded-full p-1.5 text-muted hover:text-ink">
            <ArrowLeft className="size-5" aria-hidden />
          </Link>
        )}
        <h2 className="min-w-0 flex-1 truncate font-medium" title={canvas.title}>
          {canvas.kind === "doc" ? "📝" : canvas.kind === "html" ? "🌐" : "💻"} {canvas.title}
        </h2>
        <CopyButton text={content} />
        {compact && (
          <>
            <button type="button" onClick={() => setWide((w) => !w)} aria-label={wide ? "Back to side panel" : "Full screen"} className="hidden rounded-full p-1.5 text-muted hover:text-ink md:block">
              {wide ? <Minimize2 className="size-4" aria-hidden /> : <Maximize2 className="size-4" aria-hidden />}
            </button>
            <Link href={`/canvas/${canvas.id}`} className="hidden text-xs text-muted hover:text-ink md:block">
              Open page
            </Link>
          </>
        )}
      </header>

      <div className="flex flex-wrap items-center gap-2 border-b border-white/10 px-3 py-2 text-sm">
        <div role="tablist" aria-label="Canvas view" className="flex gap-1">
          {(
            [
              ["edit", canvas.kind === "doc" ? "Edit" : "Code", Code2],
              ["preview", "Preview", Eye],
              ["changes", `Changes${stats.added || stats.removed ? ` +${stats.added} −${stats.removed}` : ""}`, FileDiff],
            ] as const
          ).map(([t, label, Icon]) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              type="button"
              onClick={() => setTab(t)}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 ${tab === t ? "bg-primary/20 text-ink ring-1 ring-primary/50" : "text-muted hover:text-ink"}`}
            >
              <Icon className="size-3.5" aria-hidden /> {label}
            </button>
          ))}
        </div>
        {versions.length > 1 && (
          <label className="ml-auto flex items-center gap-2 text-xs text-muted">
            <History className="size-3.5" aria-hidden />
            <span className="sr-only">Version</span>
            <input
              type="range"
              min={versions[0]!.n}
              max={latest!.n}
              step={1}
              value={viewing.n}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (versions.some((v) => v.n === n)) setViewN(n);
              }}
              className="w-28 accent-[var(--color-primary)]"
            />
            <span className="whitespace-nowrap">
              v{viewing.n}/{latest!.n} · {viewing.author === "ai" ? "Sahu" : "You"}
              {viewing.note ? ` · ${viewing.note}` : ""}
            </span>
          </label>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        {tab === "edit" && (
          <textarea
            ref={area}
            value={content}
            readOnly={!isLatest || Boolean(busy)}
            onChange={(e) => setDraft(e.target.value)}
            onSelect={onSelect}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "s") {
                e.preventDefault();
                if (dirty) void save();
              }
            }}
            spellCheck={!mono}
            aria-label="Canvas text"
            className={`block h-full min-h-[50vh] w-full resize-none bg-transparent p-4 outline-none ${mono ? "font-mono text-[13px] leading-5" : "text-base leading-7"}`}
          />
        )}
        {tab === "preview" &&
          (canvas.kind === "html" ? (
            <iframe
              title="Preview"
              sandbox="allow-scripts"
              srcDoc={previewDoc(content)}
              referrerPolicy="no-referrer"
              className="h-full min-h-[50vh] w-full bg-white"
            />
          ) : (
            <div className="p-4">
              <Markdown text={canvas.kind === "code" ? `\`\`\`${canvas.language ?? ""}\n${content}\n\`\`\`` : content} />
            </div>
          ))}
        {tab === "changes" && (
          <div className="p-3 font-mono text-[12.5px] leading-5">
            {!previous && <p className="mb-2 font-sans text-xs text-muted">This is the first version.</p>}
            {diff.map((l, i) => (
              <div
                key={i}
                className={`whitespace-pre-wrap break-words px-2 ${l.kind === "add" ? "bg-ok/15 text-ok" : l.kind === "del" ? "bg-fail/15 text-fail line-through decoration-fail/40" : "text-muted"}`}
              >
                <span aria-hidden className="mr-2 select-none opacity-60">
                  {l.kind === "add" ? "+" : l.kind === "del" ? "−" : " "}
                </span>
                {l.text || " "}
              </div>
            ))}
          </div>
        )}
      </div>

      {explanation && (
        <div className="relative mx-3 mb-2 max-h-48 overflow-auto rounded-2xl border border-primary/30 bg-primary/10 p-3 text-sm">
          <button type="button" onClick={() => setExplanation(null)} aria-label="Close" className="absolute top-2 right-2 text-muted hover:text-ink">
            <X className="size-4" aria-hidden />
          </button>
          <Markdown text={explanation} />
        </div>
      )}
      {error && (
        <p role="alert" className="mx-3 mb-2 text-sm text-fail">
          {error}
        </p>
      )}

      <div className="border-t border-white/10 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          {!isLatest ? (
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => void save(viewing.content, `Restored v${viewing.n}`)}
              className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs ring-1 ring-white/15 hover:text-ink"
            >
              <RotateCcw className="size-3.5" aria-hidden /> Restore v{viewing.n}
            </button>
          ) : (
            <button
              type="button"
              disabled={!dirty || Boolean(busy)}
              onClick={() => void save()}
              className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs ring-1 ring-white/15 hover:text-ink disabled:opacity-40"
            >
              {busy === "save" ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Save className="size-3.5" aria-hidden />} Save
            </button>
          )}
          {selection && tab === "edit" && (
            <span className="flex flex-wrap items-center gap-1" aria-label="Selected text actions">
              <span className="px-1 text-xs text-muted">Selection:</span>
              {ACTIONS.map(({ action, label, icon: Icon }) => (
                <button
                  key={action}
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => void ask({ action })}
                  className="inline-flex items-center gap-1 rounded-full bg-white/5 px-2.5 py-1 text-xs ring-1 ring-white/10 hover:ring-primary/50 disabled:opacity-40"
                >
                  {busy === action ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Icon className="size-3.5" aria-hidden />} {label}
                </button>
              ))}
            </span>
          )}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (instruction.trim()) void ask({ instruction: instruction.trim() });
          }}
          className="flex items-center gap-2 rounded-2xl bg-white/5 px-3 py-1.5 ring-1 ring-white/10 focus-within:ring-primary/50"
        >
          <Bot className="size-4 shrink-0 text-primary-2" aria-hidden />
          <input
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            maxLength={500}
            disabled={Boolean(busy)}
            placeholder={selection ? "Ask Sahu to change the selected part…" : "Ask Sahu to change this… e.g. isko formal bana do"}
            aria-label="Ask Sahu to edit"
            className="min-w-0 flex-1 bg-transparent py-1 text-base outline-none placeholder:text-muted/70 md:text-sm"
          />
          <button type="submit" disabled={!instruction.trim() || Boolean(busy)} aria-label="Send" className="rounded-full p-1.5 text-primary-2 disabled:opacity-30">
            {busy === "ask" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" aria-hidden />}
          </button>
        </form>
        {busy && busy !== "save" && <p className="mt-1 px-1 text-xs text-muted">Sahu is working on it… this can take a minute.</p>}
      </div>
    </div>
  );
}
