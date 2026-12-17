"use client";

import { AlertTriangle, ArrowLeft, CheckCircle2, Loader2, Play, Plus, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { apiFetch, errorMessage } from "@/components/chat/api-fetch";
import { PushToggle } from "@/components/notify/push-toggle";
import type { ScheduleDto } from "@/lib/schedules/repo";
import { parseScheduleText } from "@/lib/schedules/time";
import { relativeTime } from "@/lib/time";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

interface Draft {
  id?: string;
  title: string;
  prompt: string;
  search: boolean;
  time: string;
  days: number[];
  enabled: boolean;
}

const EMPTY: Draft = { title: "", prompt: "", search: true, time: "08:00", days: [], enabled: true };

function when(s: { hour: number; minute: number; days: number[] }): string {
  const t = `${String(s.hour).padStart(2, "0")}:${String(s.minute).padStart(2, "0")}`;
  if (!s.days.length) return `Every day at ${t}`;
  if (s.days.join() === "1,2,3,4,5") return `Weekdays at ${t}`;
  return `${s.days.map((d) => DAYS[d]).join(", ")} at ${t}`;
}

export function TasksView({
  initialSchedules,
  runs,
  defaultTimeZone,
}: {
  initialSchedules: ScheduleDto[];
  runs: { id: string; title: string; status: string; createdAt: string }[];
  defaultTimeZone: string;
}) {
  const [items, setItems] = useState(initialSchedules);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const timeZone = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone || defaultTimeZone : defaultTimeZone;

  const fromPrompt = (prompt: string) => {
    if (!draft) return;
    const parsed = parseScheduleText(prompt);
    setDraft({
      ...draft,
      prompt,
      ...(parsed && !draft.id && { time: `${String(parsed.hour).padStart(2, "0")}:${String(parsed.minute).padStart(2, "0")}`, days: parsed.days }),
    });
  };

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    setError(null);
    try {
      const [hour, minute] = draft.time.split(":").map(Number);
      const body = {
        title: draft.title.trim() || draft.prompt.trim().slice(0, 60),
        prompt: draft.prompt,
        search: draft.search,
        hour,
        minute,
        days: draft.days,
        timeZone: items.find((s) => s.id === draft.id)?.timeZone ?? timeZone,
        enabled: draft.enabled,
      };
      const res = await apiFetch(draft.id ? `/api/schedules/${draft.id}` : "/api/schedules", {
        method: draft.id ? "PUT" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(await errorMessage(res));
      const { schedule } = (await res.json()) as { schedule: ScheduleDto };
      setItems((list) => (draft.id ? list.map((s) => (s.id === schedule.id ? schedule : s)) : [...list, schedule]));
      setDraft(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save");
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (s: ScheduleDto) => {
    const res = await apiFetch(`/api/schedules/${s.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...s, enabled: !s.enabled }),
    });
    if (!res.ok) return setError(await errorMessage(res));
    const { schedule } = (await res.json()) as { schedule: ScheduleDto };
    setItems((list) => list.map((x) => (x.id === s.id ? schedule : x)));
  };

  const remove = async (s: ScheduleDto) => {
    if (!confirm(`Delete "${s.title}"?`)) return;
    const res = await apiFetch(`/api/schedules/${s.id}`, { method: "DELETE" });
    if (!res.ok) return setError(await errorMessage(res));
    setItems((list) => list.filter((x) => x.id !== s.id));
  };

  const runNow = async (s: ScheduleDto) => {
    setError(null);
    const res = await apiFetch(`/api/schedules/${s.id}/run`, { method: "POST" });
    if (!res.ok) return setError(await errorMessage(res));
    setInfo("Running now — you'll get a notification when it's done.");
    setTimeout(() => setInfo(null), 5000);
  };

  return (
    <div className="min-h-dvh pb-12">
      <header className="mx-auto flex max-w-3xl items-center gap-3 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-4">
        <Link href="/chat" aria-label="Back to chat" className="rounded-full p-2 text-muted hover:text-ink">
          <ArrowLeft className="size-5" aria-hidden />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold">⏰ Scheduled tasks</h1>
          <p className="text-xs text-muted">Sahu does it on time and sends you a notification — e.g. a news summary every morning.</p>
        </div>
        <button type="button" onClick={() => setDraft({ ...EMPTY })} className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 text-sm font-medium text-white">
          <Plus className="size-4" aria-hidden /> New
        </button>
      </header>
      <main className="mx-auto flex max-w-3xl flex-col gap-4 px-4">
        <PushToggle onError={setError} />
        {error && (
          <p role="alert" className="text-sm text-fail">
            {error}
          </p>
        )}
        {info && <p className="text-sm text-ok">{info}</p>}

        {draft && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
            className="flex flex-col gap-3 rounded-2xl border border-primary/30 bg-panel p-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-medium">{draft.id ? "Edit task" : "New task"}</h2>
              <button type="button" onClick={() => setDraft(null)} aria-label="Close" className="text-muted hover:text-ink">
                <X className="size-5" aria-hidden />
              </button>
            </div>
            <label>
              <span className="text-xs text-muted">What should Sahu do?</span>
              <textarea
                value={draft.prompt}
                rows={3}
                maxLength={1000}
                required
                onChange={(e) => fromPrompt(e.target.value)}
                placeholder="Har subah 8 baje meri news summary bhejo — top India + tech news in 5 bullets"
                className="input mt-1 resize-y"
              />
            </label>
            <label>
              <span className="text-xs text-muted">Name</span>
              <input value={draft.title} maxLength={80} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder="Morning news" className="input mt-1" />
            </label>
            <div className="flex flex-wrap items-end gap-3">
              <label>
                <span className="text-xs text-muted">Time ({timeZone})</span>
                <input type="time" required value={draft.time} onChange={(e) => setDraft({ ...draft, time: e.target.value })} className="input mt-1 w-32" />
              </label>
              <fieldset>
                <legend className="text-xs text-muted">Days (none = every day)</legend>
                <div className="mt-1 flex gap-1">
                  {DAYS.map((d, i) => {
                    const on = draft.days.includes(i);
                    return (
                      <button
                        key={d}
                        type="button"
                        aria-pressed={on}
                        onClick={() => setDraft({ ...draft, days: on ? draft.days.filter((x) => x !== i) : [...draft.days, i] })}
                        className={`rounded-full px-2 py-1 text-xs ring-1 ${on ? "bg-primary/20 ring-primary/60" : "text-muted ring-white/10"}`}
                      >
                        {d}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={draft.search} onChange={(e) => setDraft({ ...draft, search: e.target.checked })} />
              Search the web first (for news, prices, weather…)
            </label>
            <button type="submit" disabled={busy} className="self-end rounded-full bg-primary px-5 py-2 text-sm font-medium text-white disabled:opacity-50">
              {busy ? "Saving…" : "Save task"}
            </button>
          </form>
        )}

        {items.length === 0 && !draft ? (
          <p className="py-8 text-center text-sm text-muted">No scheduled tasks yet.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {items.map((s) => (
              <li key={s.id} className={`flex flex-wrap items-center gap-3 rounded-2xl border border-white/10 bg-panel px-3 py-2.5 ${s.enabled ? "" : "opacity-60"}`}>
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setDraft({ id: s.id, title: s.title, prompt: s.prompt, search: s.search, time: `${String(s.hour).padStart(2, "0")}:${String(s.minute).padStart(2, "0")}`, days: s.days, enabled: s.enabled })}>
                  <p className="truncate text-sm font-medium">{s.title}</p>
                  <p className="text-xs text-muted">
                    {when(s)} · {s.timeZone}
                    {s.enabled && ` · next ${new Date(s.nextRunAt).toLocaleString()}`}
                  </p>
                </button>
                <label className="flex items-center gap-1 text-xs text-muted">
                  <input type="checkbox" checked={s.enabled} onChange={() => void toggle(s)} /> On
                </label>
                <button type="button" onClick={() => void runNow(s)} className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs ring-1 ring-white/10 hover:text-ink">
                  <Play className="size-3.5" aria-hidden /> Run now
                </button>
                <button type="button" onClick={() => void remove(s)} aria-label={`Delete ${s.title}`} className="rounded-full p-1 text-muted hover:text-fail">
                  <Trash2 className="size-4" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}

        {runs.length > 0 && (
          <section>
            <h2 className="mb-2 text-sm font-medium text-muted">Recent results</h2>
            <ul className="flex flex-col gap-1">
              {runs.map((r) => (
                <li key={r.id}>
                  <Link href={`/tasks/runs/${r.id}`} className="flex items-center gap-2 rounded-xl px-2 py-1.5 text-sm hover:bg-white/5">
                    {r.status === "done" ? (
                      <CheckCircle2 className="size-4 text-ok" aria-hidden />
                    ) : r.status === "failed" ? (
                      <AlertTriangle className="size-4 text-fail" aria-hidden />
                    ) : (
                      <Loader2 className="size-4 animate-spin text-primary-2" aria-hidden />
                    )}
                    <span className="min-w-0 flex-1 truncate">{r.title}</span>
                    <span className="text-xs text-muted">{relativeTime(r.createdAt)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </div>
  );
}
