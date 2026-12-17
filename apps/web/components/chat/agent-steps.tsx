"use client";

import { Download, Loader2 } from "lucide-react";
import { AGENT_TOOL_ICONS, type AgentFile, type AgentStep } from "@sahu/shared";

/**
 * "What Sahu did" (build prompt §14.2): the agent's tool steps, open while it works and
 * collapsed once the answer is done. Files from create_file get a download button.
 */
export function AgentSteps({ steps, live }: { steps: AgentStep[]; live: boolean }) {
  const failed = steps.filter((s) => s.status === "failed").length;
  return (
    <details open={live || undefined} className="mb-2 rounded-2xl border border-white/10 bg-white/[0.02] px-3 py-2 text-sm">
      <summary className="cursor-pointer select-none text-muted">
        🤖 What Sahu did · {steps.length} {steps.length === 1 ? "step" : "steps"}
        {failed > 0 && ` (${failed} failed)`}
      </summary>
      <ol className="mt-2 space-y-1.5" aria-live={live ? "polite" : undefined}>
        {steps.map((s) => (
          <li key={s.n} className="flex flex-wrap items-center gap-2">
            <span aria-hidden>{AGENT_TOOL_ICONS[s.tool] ?? "🛠️"}</span>
            <span className={s.status === "failed" ? "text-fail" : undefined}>{s.label}</span>
            {s.status === "running" && <Loader2 className="size-3.5 animate-spin text-muted" aria-label="Working" />}
            {s.status === "failed" && <span className="sr-only">(failed)</span>}
            {s.file && <FileButton file={s.file} />}
          </li>
        ))}
        {!live && <li className="text-muted">✅ Answer</li>}
      </ol>
    </details>
  );
}

function FileButton({ file }: { file: AgentFile }) {
  const download = () => {
    const url = URL.createObjectURL(new Blob([file.content], { type: `${file.mime};charset=utf-8` }));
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
