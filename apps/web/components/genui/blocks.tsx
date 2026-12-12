"use client";

import { Check, ChevronLeft, ChevronRight, ExternalLink, MapPin, RotateCw } from "lucide-react";
import { useState } from "react";
import type { z } from "zod";
import type { comparisonBlock, placesBlock, quizBlock, stepsBlock, timelineBlock } from "@/lib/genui/schema";

/** The non-chart generative UI blocks. All text is rendered as text, never HTML. */

function Card({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <figure className="genui-card">
      {title && <figcaption className="mb-3 font-medium">{title}</figcaption>}
      {children}
    </figure>
  );
}

/** Checklist the user can tick (state is local to this view). */
export function StepsView({ block }: { block: z.infer<typeof stepsBlock> }) {
  const [done, setDone] = useState<Set<number>>(new Set());
  const toggle = (i: number) =>
    setDone((s) => {
      const next = new Set(s);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });
  return (
    <Card title={block.title}>
      <p className="mb-2 text-xs text-muted">
        {done.size}/{block.items.length} done
      </p>
      <ol className="flex flex-col gap-1.5">
        {block.items.map((item, i) => (
          <li key={i}>
            <label className="flex cursor-pointer items-start gap-3 rounded-xl px-2 py-1.5 hover:bg-white/5">
              <input type="checkbox" checked={done.has(i)} onChange={() => toggle(i)} className="peer sr-only" />
              <span
                aria-hidden
                className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-md ring-1 peer-focus-visible:outline-2 peer-focus-visible:outline-primary ${
                  done.has(i) ? "bg-primary-2 text-bg ring-primary-2" : "ring-white/25"
                }`}
              >
                {done.has(i) && <Check className="size-3.5" />}
              </span>
              <span className={done.has(i) ? "text-muted line-through" : ""}>
                <span className="mr-1 text-muted">{i + 1}.</span>
                {item}
              </span>
            </label>
          </li>
        ))}
      </ol>
    </Card>
  );
}

export function ComparisonView({ block }: { block: z.infer<typeof comparisonBlock> }) {
  return (
    <Card title={block.title}>
      <div className={`grid gap-3 ${block.items.length > 2 ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
        {block.items.map((it) => (
          <div key={it.name} className="flex flex-col rounded-2xl border border-white/10 p-4">
            <h4 className="font-medium">{it.name}</h4>
            <ul className="mt-2 flex-1 list-disc space-y-1 pl-4 text-sm">
              {it.points.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ul>
            {it.verdict && <p className="mt-3 rounded-xl bg-primary/10 px-3 py-2 text-sm">{it.verdict}</p>}
          </div>
        ))}
      </div>
    </Card>
  );
}

export function TimelineView({ block }: { block: z.infer<typeof timelineBlock> }) {
  return (
    <Card title={block.title}>
      <ol className="relative ml-2 border-l border-white/15">
        {block.events.map((e, i) => (
          <li key={i} className="relative pb-4 pl-5 last:pb-0">
            <span aria-hidden className="absolute top-1.5 -left-[5px] size-2.5 rounded-full bg-primary-2 ring-2 ring-bg" />
            <p className="font-mono text-xs text-primary-2">{e.date}</p>
            <p className="font-medium">{e.title}</p>
            {e.detail && <p className="text-sm text-muted">{e.detail}</p>}
          </li>
        ))}
      </ol>
    </Card>
  );
}

/** Flashcards: tap to flip, arrows to move. */
export function QuizView({ block }: { block: z.infer<typeof quizBlock> }) {
  const [i, setI] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const card = block.cards[i]!;
  const go = (d: number) => {
    setI((x) => (x + d + block.cards.length) % block.cards.length);
    setFlipped(false);
  };
  return (
    <Card title={block.title}>
      <button
        type="button"
        onClick={() => setFlipped((f) => !f)}
        aria-live="polite"
        className={`flex min-h-32 w-full flex-col items-center justify-center gap-2 rounded-2xl border p-5 text-center transition-colors ${
          flipped ? "border-primary-2/40 bg-primary-2/10" : "border-white/10 bg-white/5"
        }`}
      >
        <span className="text-xs text-muted">{flipped ? "Answer" : "Question"}</span>
        <span className="text-base">{flipped ? card.a : card.q}</span>
        <span className="mt-1 inline-flex items-center gap-1 text-xs text-muted">
          <RotateCw className="size-3" aria-hidden /> {flipped ? "Show question" : "Tap to see the answer"}
        </span>
      </button>
      {block.cards.length > 1 && (
        <div className="mt-2 flex items-center justify-between text-sm">
          <button type="button" onClick={() => go(-1)} aria-label="Previous card" className="rounded-full p-2 text-muted hover:text-ink">
            <ChevronLeft className="size-4" aria-hidden />
          </button>
          <span className="font-mono text-xs text-muted">
            {i + 1} / {block.cards.length}
          </span>
          <button type="button" onClick={() => go(1)} aria-label="Next card" className="rounded-full p-2 text-muted hover:text-ink">
            <ChevronRight className="size-4" aria-hidden />
          </button>
        </div>
      )}
    </Card>
  );
}

/** "map-free": place cards with optional links; no map API, no third-party embeds. */
export function PlacesView({ block }: { block: z.infer<typeof placesBlock> }) {
  return (
    <Card title={block.title}>
      <ul className="grid gap-2 sm:grid-cols-2">
        {block.items.map((p, i) => (
          <li key={i} className="flex gap-3 rounded-2xl border border-white/10 p-3">
            <MapPin className="mt-0.5 size-4 shrink-0 text-primary-2" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="font-medium">{p.name}</p>
              {p.area && <p className="text-xs text-muted">{p.area}</p>}
              {p.note && <p className="mt-1 text-sm">{p.note}</p>}
              {p.url && (
                <a href={p.url} target="_blank" rel="noopener noreferrer nofollow" className="mt-1 inline-flex items-center gap-1 text-xs text-primary-2 hover:underline">
                  {new URL(p.url).hostname} <ExternalLink className="size-3" aria-hidden />
                </a>
              )}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
