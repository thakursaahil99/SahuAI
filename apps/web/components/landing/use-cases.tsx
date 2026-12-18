"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useRef } from "react";

const CASES = [
  { emoji: "🎓", who: "Students", what: "Notes, doubts, exam prep and essays: explained in simple Hinglish, step by step." },
  { emoji: "🏨", who: "Hotels & restaurants", what: "Recipes, menu costing, guest replies and staff SOPs from your own documents." },
  { emoji: "🏪", who: "Shops & small business", what: "GST maths, price lists, WhatsApp replies and daily sales summaries." },
  { emoji: "💼", who: "Offices", what: "Search policies and contracts, draft letters and summarise long reports." },
  { emoji: "👨‍👩‍👧", who: "Families", what: "Government schemes, health questions in plain words, travel plans and more." },
  { emoji: "💻", who: "Developers", what: "Code with explanations, a Python sandbox for data, and Sahu over MCP in your tools." },
];

/** Snap-scrolling cards with arrow buttons (swipe on phones). */
export function UseCases() {
  const track = useRef<HTMLUListElement>(null);
  const move = (dir: 1 | -1) => track.current?.scrollBy({ left: dir * Math.min(track.current.clientWidth * 0.8, 420), behavior: "smooth" });
  return (
    <div>
      <div className="mb-6 flex items-end justify-between gap-4">
        <div>
          <h2 id="cases-title" className="text-3xl font-semibold tracking-tight md:text-4xl">
            Made for everyday India
          </h2>
          <p className="mt-2 text-muted">One assistant, many kinds of work.</p>
        </div>
        <div className="hidden gap-2 sm:flex">
          <button type="button" onClick={() => move(-1)} aria-label="Scroll back" className="glass grid size-11 place-items-center rounded-full">
            <ChevronLeft className="size-5" aria-hidden />
          </button>
          <button type="button" onClick={() => move(1)} aria-label="Scroll forward" className="glass grid size-11 place-items-center rounded-full">
            <ChevronRight className="size-5" aria-hidden />
          </button>
        </div>
      </div>
      <ul ref={track} className="flex snap-x snap-mandatory gap-4 overflow-x-auto pb-4 [scrollbar-width:none]" aria-labelledby="cases-title">
        {CASES.map((c) => (
          <li key={c.who} className="case-card w-[78%] shrink-0 snap-start sm:w-[44%] lg:w-[31%]">
            <span className="text-4xl" aria-hidden>
              {c.emoji}
            </span>
            <h3 className="mt-6 text-xl font-semibold">{c.who}</h3>
            <p className="mt-2 text-muted">{c.what}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
