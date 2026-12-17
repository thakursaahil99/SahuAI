"use client";

import { Loader2, PanelRight } from "lucide-react";
import { useState } from "react";
import { useCanvas } from "./canvas-context";

/** "Open in canvas" for an answer or a code block. Hidden where there is no canvas panel. */
export function OpenInCanvasButton({ text, language, compact = false }: { text: string; language?: string; compact?: boolean }) {
  const canvas = useCanvas();
  const [busy, setBusy] = useState(false);
  if (!canvas) return null;

  const open = async () => {
    setBusy(true);
    try {
      // A whole answer that is one big code block opens as code, not as a Markdown doc.
      const only = !language ? /^\s*```([\w+-]*)\n([\s\S]*?)\n```\s*$/.exec(text) : null;
      await canvas.openFromContent(only ? { content: only[2]!, language: only[1] || undefined } : { content: text, language });
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void open()}
      disabled={busy}
      title="Open in canvas: edit it with Sahu, with versions and a diff"
      aria-label="Open in canvas"
      className={`inline-flex items-center gap-1 rounded-lg text-xs text-muted hover:bg-white/5 hover:text-ink ${compact ? "p-1.5" : "px-2 py-1"}`}
    >
      {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <PanelRight className="size-3.5" aria-hidden />}
      {!compact && "Canvas"}
    </button>
  );
}
