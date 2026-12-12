"use client";

import { useCallback, useEffect, useState } from "react";
import type { CheckStatus, HealthReport, OverallStatus } from "@sahu/shared";

const REFRESH_MS = 10_000;

const LABELS: Record<string, string> = {
  database: "Database (Postgres + pgvector)",
  ollama: "Ollama server",
  chat_model: "Chat model",
  embed_model: "Embedding model",
  chat_model_loaded: "Model in RAM",
  searxng: "SearXNG (web search)",
  searxng_json_search: "SearXNG JSON search",
  duckduckgo_search: "DuckDuckGo search",
  config: "Configuration",
};

const DOT: Record<CheckStatus, string> = {
  ok: "bg-ok",
  warn: "bg-warn",
  fail: "bg-fail",
  skip: "bg-transparent ring-1 ring-muted",
};

const OVERALL: Record<OverallStatus, { text: string; cls: string }> = {
  ok: { text: "All green ✅", cls: "text-ok" },
  degraded: { text: "Running, with some warnings ⚠️", cls: "text-warn" },
  down: { text: "Some services are down ❌", cls: "text-fail" },
};

/** Polls /api/health and shows each dependency as a coloured row. */
export function HealthStatus() {
  const [report, setReport] = useState<HealthReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      // 503 still carries a full report body, so don't treat !ok as an error.
      const res = await fetch("/api/health", { cache: "no-store" });
      setReport((await res.json()) as HealthReport);
      setError(null);
    } catch {
      setError("The server is napping 😴 — couldn't reach /api/health");
    }
  }, []);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(id);
  }, [load]);

  return (
    <section
      aria-labelledby="health-title"
      // min-height reserves room for the check list, so the page doesn't jump when results arrive.
      className="min-h-[30rem] rounded-3xl border border-white/10 bg-panel p-5 shadow-2xl shadow-black/40 backdrop-blur"
    >
      <div className="mb-4 flex items-baseline justify-between gap-3">
        <h2 id="health-title" className="text-lg font-medium">
          System status
        </h2>
        <button
          type="button"
          onClick={() => void load()}
          className="rounded-full px-3 py-1 text-sm text-muted ring-1 ring-white/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-primary"
        >
          Refresh
        </button>
      </div>

      <div aria-live="polite">
        {error && <p className="text-fail">{error}</p>}
        {!report && !error && <p className="text-muted">Checking…</p>}

        {report && (
          <>
            <p className={`mb-3 font-medium ${OVERALL[report.status].cls}`}>{OVERALL[report.status].text}</p>
            <ul className="divide-y divide-white/5">
              {report.checks.map((c) => (
                <li key={c.name} className="flex items-start gap-3 py-2.5">
                  <span className={`mt-1.5 size-2.5 shrink-0 rounded-full ${DOT[c.status]}`} aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="flex justify-between gap-2">
                      <span>{LABELS[c.name] ?? c.name}</span>
                      <span className="font-mono text-xs text-muted">{c.latencyMs}ms</span>
                    </div>
                    {c.detail && <p className="text-sm break-words text-muted">{c.detail}</p>}
                  </div>
                  <span className="sr-only">{c.status}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 font-mono text-xs text-muted">
              v{report.version} · uptime {report.uptimeSec}s · {new Date(report.timestamp).toLocaleTimeString()}
            </p>
          </>
        )}
      </div>
    </section>
  );
}
