"use client";

import { Check, Download, Pencil, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { apiFetch, errorMessage } from "@/components/chat/api-fetch";
import type { LessonDto } from "@/lib/learning/lessons";
import { relativeTime } from "@/lib/time";

interface Status {
  approved: number;
  pending: number;
  personal: number;
  pairs: number;
  liked: number;
  needed: number;
  ready: boolean;
}
type Filter = "pending" | "approved" | "all";

const send = (url: string, method: string, body?: unknown) =>
  apiFetch(url, { method, ...(body !== undefined && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });

/** Admin → Learning: what Sahu learned from corrections, and when it's time to train a new version. */
export function LearningTab({ notify }: { notify: (text: string, error?: boolean) => void }) {
  const [filter, setFilter] = useState<Filter>("pending");
  const [data, setData] = useState<{ status: Status; lessons: LessonDto[] } | null>(null);
  const [editing, setEditing] = useState<{ id: string | null; question: string; answer: string } | null>(null);

  const load = useCallback(async () => {
    const res = await apiFetch(`/api/admin/lessons?filter=${filter}`);
    if (!res.ok) return notify(await errorMessage(res), true);
    setData(await res.json());
  }, [filter, notify]);
  useEffect(() => void load(), [load]);

  const act = async (res: Response, done: string) => {
    if (!res.ok) return notify(await errorMessage(res), true);
    notify(done);
    setEditing(null);
    void load();
  };
  const save = () => {
    if (!editing) return;
    const body = { question: editing.question, answer: editing.answer };
    void (editing.id ? send(`/api/admin/lessons/${editing.id}`, "PATCH", body) : send("/api/admin/lessons", "POST", body)).then((r) => act(r, "Lesson saved ✓"));
  };

  if (!data) return <p className="text-sm text-muted">Loading…</p>;
  const s = data.status;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted">
        Sahu learns in two steps. <strong className="text-ink">Right away:</strong> when someone presses 👎 and writes the right answer, Sahu uses it for their similar
        questions from then on, and for everyone once you approve it here (only from people who turned on “Help improve Sahu”).{" "}
        <strong className="text-ink">For real:</strong> the same corrections train the next model version.
      </p>

      <section aria-labelledby="train-title" className="rounded-2xl border border-white/10 bg-panel p-4 text-sm">
        <h2 id="train-title" className="font-medium">
          {s.ready ? "✅ Enough to train a new Sahu version" : "Training the next version"}
        </h2>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuemin={0} aria-valuemax={s.needed} aria-valuenow={Math.min(s.pairs, s.needed)} aria-label="Corrected answers collected">
          <div className="h-full bg-primary" style={{ width: `${Math.min(100, (s.pairs / s.needed) * 100)}%` }} />
        </div>
        <p className="mt-2 text-muted">
          {s.pairs} of {s.needed} corrected answers (with permission) · {s.liked} 👍 answers · lessons: {s.approved} for everyone, {s.pending} to check, {s.personal} personal
        </p>
        {s.ready && (
          <ol className="mt-2 list-decimal pl-5 text-muted">
            <li>Download the pairs and read them.</li>
            <li>Run training/notebooks/05_dpo_sahu1x.ipynb on a free Colab GPU (needs sahu-1 from notebook 02).</li>
            <li>Import it (training/README.md, step 9), then Evals → run Full → Make it live.</li>
          </ol>
        )}
        <a href="/api/admin/feedback/export?format=dpo" download className="mt-3 inline-flex items-center gap-2 rounded-full px-3 py-1.5 ring-1 ring-white/15 hover:bg-white/5">
          <Download className="size-4" aria-hidden /> Corrected answers (DPO)
        </a>
      </section>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        {(["pending", "approved", "all"] as const).map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
            className={`rounded-full px-3 py-1.5 ring-1 ${filter === f ? "bg-white/10 text-ink ring-white/20" : "text-muted ring-white/10 hover:text-ink"}`}
          >
            {f === "pending" ? `To check (${s.pending})` : f === "approved" ? `For everyone (${s.approved})` : "All shared"}
          </button>
        ))}
        <button type="button" onClick={() => setEditing({ id: null, question: "", answer: "" })} className="ml-auto rounded-full bg-primary px-4 py-1.5 font-medium text-white">
          Teach Sahu something
        </button>
      </div>

      {editing && (
        <form
          className="flex flex-col gap-2 rounded-2xl border border-white/10 bg-panel p-4 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <label className="flex flex-col gap-1">
            <span className="text-muted">Question</span>
            <input className="input" maxLength={600} value={editing.question} onChange={(e) => setEditing({ ...editing, question: e.target.value })} placeholder="e.g. Hotel ka check-out time kya hai?" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-muted">Good answer</span>
            <textarea className="input" rows={4} maxLength={1500} value={editing.answer} onChange={(e) => setEditing({ ...editing, answer: e.target.value })} />
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setEditing(null)} className="rounded-full px-3 py-1.5 ring-1 ring-white/10">
              Cancel
            </button>
            <button type="submit" disabled={editing.question.trim().length < 3 || !editing.answer.trim()} className="rounded-full bg-primary px-4 py-1.5 font-medium text-white disabled:opacity-50">
              Save{editing.id ? "" : " for everyone"}
            </button>
          </div>
        </form>
      )}

      {data.lessons.length === 0 ? (
        <p className="text-sm text-muted">{filter === "pending" ? "Nothing to check." : "No lessons yet."}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {data.lessons.map((l) => (
            <li key={l.id} className="rounded-2xl border border-white/10 bg-panel p-4 text-sm">
              <p className="font-medium">{l.question}</p>
              <p className="mt-1 whitespace-pre-wrap text-muted">{l.answer}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
                <span>
                  {l.by} · {relativeTime(l.updatedAt)} · {l.shared === "approved" ? "for everyone" : l.shared === "pending" ? "waiting for you" : l.shared === "rejected" ? "personal only" : "personal"}
                </span>
                <span className="ml-auto flex gap-1">
                  {l.shared !== "approved" && (
                    <button type="button" onClick={() => void send(`/api/admin/lessons/${l.id}`, "PATCH", { shared: "approved" }).then((r) => act(r, "Approved: Sahu uses it for everyone"))} className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-ok ring-1 ring-ok/40 hover:bg-ok/10">
                      <Check className="size-3.5" aria-hidden /> Approve
                    </button>
                  )}
                  {l.shared !== "rejected" && l.by !== "admin" && (
                    <button type="button" onClick={() => void send(`/api/admin/lessons/${l.id}`, "PATCH", { shared: "rejected" }).then((r) => act(r, "Kept personal"))} className="inline-flex items-center gap-1 rounded-full px-2 py-1 ring-1 ring-white/15 hover:bg-white/5">
                      <X className="size-3.5" aria-hidden /> Personal only
                    </button>
                  )}
                  <button type="button" onClick={() => setEditing({ id: l.id, question: l.question, answer: l.answer })} aria-label="Edit lesson" className="rounded-full p-1.5 hover:bg-white/5">
                    <Pencil className="size-3.5" aria-hidden />
                  </button>
                  <button type="button" onClick={() => void send(`/api/admin/lessons/${l.id}`, "DELETE").then((r) => act(r, "Lesson deleted"))} aria-label="Delete lesson" className="rounded-full p-1.5 hover:bg-white/5 hover:text-fail">
                    <Trash2 className="size-3.5" aria-hidden />
                  </button>
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
