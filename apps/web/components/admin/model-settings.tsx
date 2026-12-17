"use client";

import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { apiFetch, errorMessage } from "@/components/chat/api-fetch";

/** Shape of GET /api/admin/models (kept local: admin-only, not shared with the API package). */
interface ModelInfo {
  id: string;
  ollamaTag: string;
  label: string;
  contextLength: number;
  capabilities: string[];
  speedTier: string;
  sizeGb?: number;
  license: string;
  note?: string;
  installedTag?: string;
}
interface Feature {
  available: boolean;
  detail: string;
}
interface ModelsSnapshot {
  choice: { main: string; fast?: string | null };
  defaults: { main: string; fast: string | null };
  overrides: { main?: string | null; fast?: string | null };
  installed: ModelInfo[] | null;
  suggestions: ModelInfo[];
  capabilities: {
    gpu: { name: string; vramGb: number } | null;
    ramGb: number;
    cpuCores: number;
    features: Record<string, Feature>;
  };
}

const FEATURE_LABELS: Record<string, string> = {
  deepThink: "Deep think",
  tools: "Tools / agent mode",
  vision: "Image understanding",
  imageGeneration: "Image generation",
  voiceTyping: "Voice typing (server)",
  readAloud: "Read aloud",
};

/** /admin → Models: pick the main and fast model (build prompt §14.1), see what this server can do. */
export function ModelSettings({ notify }: { notify: (text: string, error?: boolean) => void }) {
  const [data, setData] = useState<ModelsSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await apiFetch("/api/admin/models");
    if (!res.ok) return setError(await errorMessage(res));
    setError(null);
    setData((await res.json()) as ModelsSnapshot);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (patch: { main?: string | null; fast?: string | null }) => {
    setBusy(true);
    const res = await apiFetch("/api/admin/models", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(patch),
    });
    setBusy(false);
    if (!res.ok) return notify(await errorMessage(res), true);
    setData((await res.json()) as ModelsSnapshot);
    notify("Model saved ✓ (used from the next message)");
  };

  const installed = data?.installed ?? [];
  const chatModels = installed.filter((m) => m.capabilities.includes("chat"));
  const caps = data?.capabilities;

  return (
    <section aria-labelledby="model-settings" className="rounded-3xl border border-white/10 bg-panel p-5">
      <div className="flex items-center gap-2">
        <h2 id="model-settings" className="font-medium">
          Models
        </h2>
        <button
          type="button"
          onClick={() => void load()}
          aria-label="Refresh models"
          className="ml-auto rounded-full p-1.5 text-muted hover:text-ink"
        >
          <RefreshCw className="size-4" aria-hidden />
        </button>
      </div>

      {error && <p className="mt-3 text-sm text-red-300">{error}</p>}
      {!data && !error && <p className="mt-3 text-sm text-muted">Loading…</p>}

      {data && (
        <>
          {data.installed === null && (
            <p className="mt-3 text-sm text-amber-300">Can&apos;t reach Ollama — start it to see and switch models.</p>
          )}

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-muted">Main model (answers)</span>
              <select
                value={data.choice.main}
                disabled={busy || data.installed === null}
                onChange={(e) => void save({ main: e.target.value === data.defaults.main ? null : e.target.value })}
                className="rounded-xl border border-white/10 bg-panel px-3 py-2 text-base outline-none focus:border-primary"
              >
                {!chatModels.some((m) => m.installedTag === data.choice.main) && (
                  <option value={data.choice.main}>{data.choice.main} (not installed)</option>
                )}
                {chatModels.map((m) => (
                  <option key={m.installedTag} value={m.installedTag}>
                    {m.installedTag} — {m.label}
                  </option>
                ))}
              </select>
              <span className="text-xs text-muted">Default from .env: {data.defaults.main}</span>
            </label>

            <label className="flex flex-col gap-1 text-sm">
              <span className="text-muted">Fast model (short, easy messages + titles)</span>
              <select
                value={data.choice.fast ?? ""}
                disabled={busy || data.installed === null}
                onChange={(e) => void save({ fast: e.target.value })}
                className="rounded-xl border border-white/10 bg-panel px-3 py-2 text-base outline-none focus:border-primary"
              >
                <option value="">None — main model does everything</option>
                {chatModels
                  .filter((m) => m.installedTag !== data.choice.main)
                  .map((m) => (
                    <option key={m.installedTag} value={m.installedTag}>
                      {m.installedTag} — {m.label}
                    </option>
                  ))}
              </select>
              <span className="text-xs text-muted">
                Documents, code, forced search and Deep think always use the main model.
              </span>
            </label>
          </div>

          {(data.overrides.main || data.overrides.fast !== null) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void save({ main: null, fast: null })}
              className="mt-3 text-xs text-primary-2 hover:underline"
            >
              Reset to .env defaults
            </button>
          )}

          {caps && (
            <div className="mt-5">
              <h3 className="text-sm text-muted">This server</h3>
              <p className="mt-1 text-sm">
                {caps.gpu ? `${caps.gpu.name} (${caps.gpu.vramGb} GB)` : "No NVIDIA GPU detected"} · {caps.ramGb} GB RAM ·{" "}
                {caps.cpuCores} CPU threads
              </p>
              <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                {Object.entries(caps.features).map(([key, f]) => (
                  <li key={key} className="rounded-2xl border border-white/10 px-3 py-2 text-sm">
                    <span aria-hidden>{f.available ? "✅" : "⛔"}</span> {FEATURE_LABELS[key] ?? key}
                    <span className="block text-xs text-muted">{f.available ? f.detail : `Not available on this server — ${f.detail}`}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {data.suggestions.length > 0 && (
            <details className="mt-5 text-sm">
              <summary className="cursor-pointer text-muted">Other models you can install</summary>
              <ul className="mt-2 space-y-2">
                {data.suggestions.map((m) => (
                  <li key={m.id}>
                    <span className="font-medium">{m.label}</span>
                    {m.sizeGb ? ` · ${m.sizeGb} GB` : ""} · {m.license}
                    {m.note && <span className="block text-xs text-muted">{m.note}</span>}
                    <code className="inline-code mt-1 inline-block">ollama pull {m.ollamaTag}</code>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}
