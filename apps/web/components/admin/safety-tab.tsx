"use client";

import { Check } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { apiFetch, errorMessage } from "@/components/chat/api-fetch";
import { relativeTime } from "@/lib/time";

interface GuardEventDto {
  id: string;
  kind: "input" | "output" | "injection";
  label: string;
  by: "rules" | "model";
  email: string | null;
  excerpt: string | null;
  origin: string | null;
  reviewed: boolean;
  createdAt: string;
}
interface Data {
  on: boolean;
  model: string | null;
  modelInstalled: boolean;
  open: number;
  more: boolean;
  events: GuardEventDto[];
}

const KIND = { input: "Question not answered", output: "Answer taken back", injection: "Cut out of a page or file" };

/** Admin → Safety: what the guardrails stopped (build prompt §14.12). */
export function SafetyTab({ notify }: { notify: (text: string, error?: boolean) => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [openOnly, setOpenOnly] = useState(true);

  const load = useCallback(
    async (before?: string) => {
      const q = new URLSearchParams({ ...(openOnly && { open: "1" }), ...(before && { before }) });
      const res = await apiFetch(`/api/admin/guard?${q}`);
      if (!res.ok) return notify(await errorMessage(res), true);
      const next = (await res.json()) as Data;
      setData((prev) => (before && prev ? { ...next, events: [...prev.events, ...next.events] } : next));
    },
    [openOnly, notify],
  );
  useEffect(() => void load(), [load]);

  const review = async (ids: string[]) => {
    const res = await apiFetch("/api/admin/guard", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids, reviewed: true }) });
    if (!res.ok) return notify(await errorMessage(res), true);
    void load();
  };

  if (!data) return <p className="text-sm text-muted">Loading…</p>;
  const unreviewed = data.events.filter((e) => !e.reviewed).map((e) => e.id).slice(0, 50);
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted">
        {data.on ? "🛡️ Guardrails are on." : "⚠️ Guardrails are off (GUARDRAILS=off in .env)."}{" "}
        {data.model
          ? data.modelInstalled
            ? `Safety model: ${data.model}.`
            : `Safety model ${data.model} isn't installed. Run: ollama pull ${data.model}`
          : "Only rules are used; set GUARD_MODEL to add a safety model that also checks answers."}{" "}
        Text is shortened and masked, self-harm entries hide the text and the person, and everything is deleted after 90 days.
      </p>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {[true, false].map((v) => (
          <button
            key={String(v)}
            type="button"
            aria-pressed={openOnly === v}
            onClick={() => setOpenOnly(v)}
            className={`rounded-full px-3 py-1.5 ring-1 ${openOnly === v ? "bg-white/10 text-ink ring-white/20" : "text-muted ring-white/10 hover:text-ink"}`}
          >
            {v ? `To review (${data.open})` : "All"}
          </button>
        ))}
        {unreviewed.length > 0 && (
          <button type="button" onClick={() => void review(unreviewed)} className="ml-auto rounded-full px-3 py-1.5 ring-1 ring-white/15 hover:bg-white/5">
            Mark these as reviewed
          </button>
        )}
      </div>
      {data.events.length === 0 ? (
        <p className="text-sm text-muted">{openOnly ? "Nothing to review." : "Nothing logged yet."}</p>
      ) : (
        <ul className="divide-y divide-white/5 rounded-2xl border border-white/10">
          {data.events.map((e) => (
            <li key={e.id} className="flex items-start gap-3 px-4 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <p>
                  <strong>{e.label}</strong> <span className="text-muted">· {KIND[e.kind]}</span>
                </p>
                {e.excerpt && <p className="mt-1 break-words whitespace-pre-wrap">{e.excerpt}</p>}
                <p className="mt-1 text-xs break-all text-muted">
                  {[e.email, e.origin, e.by === "model" ? "safety model" : "rules", relativeTime(e.createdAt)].filter(Boolean).join(" · ")}
                </p>
              </div>
              {!e.reviewed && (
                <button type="button" onClick={() => void review([e.id])} aria-label="Mark as reviewed" className="rounded-full p-1.5 text-muted hover:bg-white/5 hover:text-ok">
                  <Check className="size-4" aria-hidden />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {data.more && (
        <button type="button" onClick={() => void load(data.events.at(-1)!.createdAt)} className="self-center rounded-full px-4 py-2 text-sm text-muted ring-1 ring-white/10 hover:text-ink">
          Load more
        </button>
      )}
    </div>
  );
}
