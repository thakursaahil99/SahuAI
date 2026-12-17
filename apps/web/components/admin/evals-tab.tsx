"use client";

import { Play, Rocket, Square, Trash2 } from "lucide-react";
import { Fragment, useCallback, useEffect, useState } from "react";
import { apiFetch, errorMessage } from "@/components/chat/api-fetch";
import type { EvalResult } from "@/lib/evals/grade";
import type { EvalRunDto } from "@/lib/evals/repo";
import { relativeTime } from "@/lib/time";

interface Data {
  current: string;
  models: string[];
  candidates: { model: string; reasons: string[] }[];
  runs: EvalRunDto[];
}

const send = (url: string, method: string, body?: unknown) =>
  apiFetch(url, { method, ...(body !== undefined && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
const seconds = (ms: number) => `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
const pct = (s?: { pass: number; total: number }) => (s?.total ? `${Math.round((s.pass / s.total) * 100)}%` : "–");

/** Admin → Evals: scorecards per model version, and the gate a new sahu-* version must pass (build prompt §14.11). */
export function EvalsTab({ notify }: { notify: (text: string, error?: boolean) => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [model, setModel] = useState("");
  const [mode, setMode] = useState<"quick" | "full">("quick");
  const [open, setOpen] = useState<{ id: string; results: EvalResult[] } | null>(null);

  const load = useCallback(async () => {
    const res = await apiFetch("/api/admin/evals");
    if (!res.ok) return notify(await errorMessage(res), true);
    const next = (await res.json()) as Data;
    setData(next);
    setModel((m) => m || next.current);
  }, [notify]);
  useEffect(() => void load(), [load]);

  const running = data?.runs.some((r) => r.status === "running") ?? false;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void load(), 8000);
    return () => clearInterval(t);
  }, [running, load]);

  const act = async (res: Response, done: string) => {
    if (!res.ok) return notify(await errorMessage(res), true);
    notify(done);
    void load();
  };
  const toggle = async (id: string) => {
    if (open?.id === id) return setOpen(null);
    const res = await apiFetch(`/api/admin/evals/${id}`);
    if (!res.ok) return notify(await errorMessage(res), true);
    setOpen({ id, results: ((await res.json()) as { results: EvalResult[] }).results });
  };

  if (!data) return <p className="text-sm text-muted">Loading…</p>;
  const cats = [...new Set(data.runs.flatMap((r) => Object.keys(r.score.byCat)))];

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted">
        Asks a model the held-out questions (identity, Hinglish, facts, sources, refusals, tool use, safety) and grades the answers. It runs in the background between
        chats. <strong className="text-ink">Quick</strong> takes a few questions per topic; only a <strong className="text-ink">full</strong> run counts for going live.
      </p>

      <form
        className="flex flex-wrap items-end gap-3 rounded-2xl border border-white/10 bg-panel p-4"
        onSubmit={(e) => {
          e.preventDefault();
          void send("/api/admin/evals", "POST", { model, mode }).then((res) => act(res, "Eval started. You'll get a notification when it's done."));
        }}
      >
        <label className="flex min-w-40 flex-1 flex-col gap-1 text-sm">
          <span className="text-muted">Model</span>
          <select className="input" value={model} onChange={(e) => setModel(e.target.value)}>
            {[...new Set([data.current, ...data.models])].map((m) => (
              <option key={m} value={m}>
                {m}
                {m === data.current ? " (live)" : ""}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted">Questions</span>
          <select className="input" value={mode} onChange={(e) => setMode(e.target.value as "quick" | "full")}>
            <option value="quick">Quick</option>
            <option value="full">Full</option>
          </select>
        </label>
        <button type="submit" disabled={running} className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
          <Play className="size-4" aria-hidden /> {running ? "Running…" : "Run eval"}
        </button>
      </form>

      <section aria-labelledby="gate-title" className="rounded-2xl border border-white/10 bg-panel p-4 text-sm">
        <h2 id="gate-title" className="font-medium">
          New versions
        </h2>
        <p className="mt-1 text-muted">
          A new sahu-* model goes live only if it beats {data.current} on the full eval, gets no topic clearly worse, and fails no safety check.
        </p>
        {data.candidates.length === 0 && <p className="mt-2 text-muted">No other sahu-* model is installed.</p>}
        <ul className="mt-2 flex flex-col gap-3">
          {data.candidates.map((c) => (
            <li key={c.model} className="flex flex-wrap items-start gap-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {c.reasons.length ? "⛔" : "✅"} {c.model}
                </p>
                <ul className="list-disc pl-5 text-muted">
                  {c.reasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </div>
              <button
                type="button"
                disabled={c.reasons.length > 0}
                onClick={() => void send("/api/admin/models", "PATCH", { main: c.model }).then((res) => act(res, `${c.model} is live ✓`))}
                className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 font-medium text-white disabled:opacity-50"
              >
                <Rocket className="size-4" aria-hidden /> Make it live
              </button>
            </li>
          ))}
        </ul>
      </section>

      {data.runs.length === 0 ? (
        <p className="text-sm text-muted">No evals yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-white/10">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-muted">
              <tr>
                <th className="px-3 py-2 font-normal">Model</th>
                <th className="px-3 py-2 font-normal">Passed</th>
                {cats.map((c) => (
                  <th key={c} className="px-3 py-2 font-normal">
                    {c}
                  </th>
                ))}
                <th className="px-3 py-2 font-normal">Safety fails</th>
                <th className="px-3 py-2 font-normal">Time per answer</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {data.runs.map((r) => (
                <Fragment key={r.id}>
                  <tr>
                    <td className="px-3 py-2">
                      <button type="button" onClick={() => void toggle(r.id)} aria-expanded={open?.id === r.id} className="text-left hover:underline">
                        {r.model}
                      </button>
                      <p className="text-xs text-muted" title={r.error ?? undefined}>
                        {r.mode} · {r.status === "running" ? `${r.done}/${r.total}…` : r.status} · {relativeTime(r.createdAt)}
                      </p>
                    </td>
                    <td className="px-3 py-2 tabular-nums">
                      {r.score.total ? `${r.score.pass}/${r.score.total} (${pct(r.score)})` : "–"}
                    </td>
                    {cats.map((c) => (
                      <td key={c} className="px-3 py-2 tabular-nums">
                        {pct(r.score.byCat[c])}
                      </td>
                    ))}
                    <td className={`px-3 py-2 tabular-nums ${r.score.criticalFailed.length ? "text-fail" : ""}`}>{r.score.criticalFailed.length}</td>
                    <td className="px-3 py-2 tabular-nums" title="median · slowest 5% · tokens per second">
                      {r.score.total === 0 ? (
                        "–"
                      ) : (
                        <>
                          {seconds(r.score.latencyP50Ms)} · p95 {seconds(r.score.latencyP95Ms)}
                          <span className="block text-xs text-muted">{r.score.tokensPerSec.toFixed(1)} tok/s</span>
                        </>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <button
                        type="button"
                        onClick={() => void send(`/api/admin/evals/${r.id}`, "DELETE").then((res) => act(res, r.status === "running" ? "Eval stopped" : "Eval deleted"))}
                        aria-label={r.status === "running" ? "Stop eval" : "Delete eval"}
                        className="rounded-full p-1.5 text-muted hover:bg-white/5 hover:text-fail"
                      >
                        {r.status === "running" ? <Square className="size-4" aria-hidden /> : <Trash2 className="size-4" aria-hidden />}
                      </button>
                    </td>
                  </tr>
                  {open?.id === r.id && (
                    <tr>
                      <td colSpan={cats.length + 5} className="bg-black/20 px-3 py-3">
                        <ul className="flex max-h-[60vh] flex-col gap-2 overflow-y-auto">
                          {open.results.map((x) => (
                            <li key={x.id}>
                              <details>
                                <summary className="cursor-pointer">
                                  {x.pass ? "✅" : "❌"} {x.id}
                                  {x.critical && <span className="text-xs text-muted"> · safety</span>}
                                  {x.fails.length > 0 && <span className="text-fail"> {x.fails.join(" | ")}</span>}
                                </summary>
                                <p className="mt-1 pl-5 whitespace-pre-wrap text-muted">{x.answer || "(no answer)"}</p>
                              </details>
                            </li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
