"use client";

import { PenLine } from "lucide-react";
import { useState } from "react";
import { apiFetch, errorMessage } from "./api-fetch";

/** After 👎: the user can write how the answer should have been (preference data for DPO, build prompt §14.11). */
export function BetterAnswer({ messageId, answer, saved }: { messageId: string; answer: string; saved: string | null }) {
  const [current, setCurrent] = useState(saved);
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (text: string) => {
    setBusy(true);
    setError(null);
    const res = await apiFetch(`/api/messages/${messageId}/feedback`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ value: -1, better: text }),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) return setError(res ? await errorMessage(res) : "Couldn't save. Check your connection.");
    setCurrent(text || null);
    setDraft(null);
  };

  if (draft === null) {
    return (
      <button type="button" onClick={() => setDraft(current ?? answer)} className="mt-1 inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-muted hover:bg-white/5 hover:text-ink">
        <PenLine className="size-3.5" aria-hidden /> {current ? "Sahu learned this ✓ — edit" : "Teach Sahu the right answer"}
      </button>
    );
  }
  return (
    <form
      className="mt-2 rounded-2xl border border-white/10 bg-panel p-3"
      onSubmit={(e) => {
        e.preventDefault();
        void save(draft.trim());
      }}
    >
      <label className="text-sm font-medium" htmlFor={`better-${messageId}`}>
        How should Sahu have answered?
      </label>
      <textarea id={`better-${messageId}`} className="input mt-2" rows={6} maxLength={8000} value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus />
      <p className="mt-2 text-xs text-muted">
        Sahu uses this for your similar questions from now on. With “Help improve Sahu” on in Settings it can, after the admin checks it, help everyone and train the next Sahu version.
      </p>
      {error && (
        <p role="alert" className="mt-2 text-sm text-fail">
          {error}
        </p>
      )}
      <div className="mt-2 flex justify-end gap-2 text-sm">
        {current && (
          <button type="button" disabled={busy} onClick={() => void save("")} className="mr-auto rounded-full px-3 py-1.5 text-muted hover:text-fail">
            Delete
          </button>
        )}
        <button type="button" onClick={() => setDraft(null)} className="rounded-full px-3 py-1.5 ring-1 ring-white/10 hover:bg-white/5">
          Cancel
        </button>
        <button type="submit" disabled={busy || !draft.trim() || draft.trim() === answer.trim()} className="rounded-full bg-primary px-4 py-1.5 font-medium text-white disabled:opacity-50">
          Save
        </button>
      </div>
    </form>
  );
}
