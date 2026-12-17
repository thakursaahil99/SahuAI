"use client";

import { Download, Loader2 } from "lucide-react";
import { AGENT_TOOL_ICONS, type AgentFile, type AgentStep, type AgentToolName } from "@sahu/shared";

const isImage = (f: AgentFile) => Boolean(f.inline) && f.encoding === "base64" && f.mime.startsWith("image/");

/**
 * "What Sahu did" (build prompt §14.2): the agent's tool steps, open while it works and
 * collapsed once the answer is done. Files get a download button; charts from 🐍 Python
 * are shown below the list, so they stay visible when it folds.
 */
export function AgentSteps({ steps, live }: { steps: AgentStep[]; live: boolean }) {
  const failed = steps.filter((s) => s.status === "failed").length;
  const images = steps.flatMap((s) => (s.files ?? []).filter(isImage));
  return (
    <>
      <details open={live || undefined} className="mb-2 rounded-2xl border border-white/10 bg-white/[0.02] px-3 py-2 text-sm">
        <summary className="cursor-pointer select-none text-muted">
          🤖 What Sahu did · {steps.length} {steps.length === 1 ? "step" : "steps"}
          {failed > 0 && ` (${failed} failed)`}
        </summary>
        <ol className="mt-2 space-y-1.5" aria-live={live ? "polite" : undefined}>
          {steps.map((s) => (
            <li key={s.n} className="flex flex-wrap items-center gap-2">
              <span aria-hidden>{s.tool.startsWith("mcp__") ? "🔌" : (AGENT_TOOL_ICONS[s.tool as AgentToolName] ?? "🛠️")}</span>
              <span className={s.status === "failed" ? "text-fail" : undefined}>{s.label}</span>
              {s.status === "running" && <Loader2 className="size-3.5 animate-spin text-muted" aria-label="Working" />}
              {s.status === "failed" && <span className="sr-only">(failed)</span>}
              {(s.files ?? []).map((f) => (
                <FileButton key={f.name} file={f} />
              ))}
            </li>
          ))}
          {!live && <li className="text-muted">✅ Answer</li>}
        </ol>
      </details>
      {images.length > 0 && (
        <div className="mb-3 grid gap-2">
          {images.map((f, i) => (
            <figure key={`${f.name}-${i}`} className="overflow-hidden rounded-2xl border border-white/10 bg-white">
              {/* eslint-disable-next-line @next/next/no-img-element -- data URL from the sandbox, not an optimisable asset */}
              <img src={`data:${f.mime};base64,${f.content}`} alt={`Chart made by Python (${f.name})`} className="mx-auto max-h-[420px] w-auto" />
            </figure>
          ))}
        </div>
      )}
    </>
  );
}

function FileButton({ file }: { file: AgentFile }) {
  const download = () => {
    const blob =
      file.encoding === "base64"
        ? new Blob([Uint8Array.from(atob(file.content), (c) => c.charCodeAt(0))], { type: file.mime })
        : new Blob([file.content], { type: `${file.mime};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  return (
    <button
      type="button"
      onClick={download}
      className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs text-primary-2 ring-1 ring-primary-2/40 hover:bg-primary-2/10"
    >
      <Download className="size-3.5" aria-hidden />
      {file.name}
    </button>
  );
}
