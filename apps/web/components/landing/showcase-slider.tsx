"use client";

import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

interface Slide {
  id: string;
  tab: string;
  title: string;
  body: string;
  screen: ReactNode;
}

const Q = ({ children }: { children: ReactNode }) => (
  <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-primary/25 px-3.5 py-2 text-sm">{children}</p>
);
const A = ({ children }: { children: ReactNode }) => (
  <div className="flex gap-2.5">
    <span aria-hidden className="mt-0.5 size-6 shrink-0 rounded-full bg-gradient-to-br from-primary to-primary-2" />
    <div className="min-w-0 text-sm leading-relaxed">{children}</div>
  </div>
);
const Chip = ({ children }: { children: ReactNode }) => <span className="cite-pill">{children}</span>;

const SLIDES: Slide[] = [
  {
    id: "chat",
    tab: "Hinglish chat",
    title: "Talks the way you talk",
    body: "English, हिंदी or Hinglish: Sahu answers in the same language and style you ask in.",
    screen: (
      <>
        <Q>Bhai 12th ke baad BCA ya B.Tech, kya better rahega?</Q>
        <A>
          Dono acche hain, par depend karta hai: <strong>B.Tech</strong> 4 saal, engineering + zyada placements; <strong>BCA</strong> 3 saal, kam fees, coding pe focus.
          Agar maths strong hai aur budget theek hai, B.Tech. Jaldi job chahiye, toh BCA + MCA bhi accha raasta hai.
        </A>
      </>
    ),
  },
  {
    id: "search",
    tab: "Web search",
    title: "Fresh answers, with sources",
    body: "For news, prices and today's events Sahu searches the web, reads the pages and cites every fact.",
    screen: (
      <>
        <Q>Aaj Delhi mein sone ka bhav kya hai?</Q>
        <A>
          Aaj 24 carat sona lagbhag ₹78,400 per 10 g chal raha hai <Chip>1</Chip>, 22 carat ₹71,900 <Chip>2</Chip>.
          <div className="mt-2 flex flex-wrap gap-1.5 text-xs text-muted">
            <span className="glass rounded-full px-2 py-0.5">🌐 goodreturns.in</span>
            <span className="glass rounded-full px-2 py-0.5">🌐 ibja.co</span>
          </div>
        </A>
        <p className="text-center text-[11px] text-muted">Example answer: prices change daily</p>
      </>
    ),
  },
  {
    id: "docs",
    tab: "Your documents",
    title: "Ask your PDFs anything",
    body: "Upload a PDF, Word file or sheet. Sahu finds the right page and shows where each answer came from.",
    screen: (
      <>
        <div className="glass flex w-fit items-center gap-2 rounded-xl px-3 py-2 text-xs">
          📄 <strong>HR-policy-2026.pdf</strong> <span className="text-ok">✓ ready · 42 pages</span>
        </div>
        <Q>Maternity leave kitne din ki hai?</Q>
        <A>
          26 hafte (182 din) paid leave milti hai, aur 8 hafte delivery se pehle li ja sakti hai. <span className="doc-pill">📄 HR-policy-2026.pdf, p.17</span>
        </A>
      </>
    ),
  },
  {
    id: "research",
    tab: "Deep Research",
    title: "A cited report while you rest",
    body: "Ask a big question: Sahu splits it up, reads many sources and writes a report. You get a notification when it's ready.",
    screen: (
      <>
        <Q>Solar rooftop subsidy in India: kya milta hai, kaise apply karein?</Q>
        <div className="glass rounded-2xl p-3 text-sm">
          <p className="font-medium">📚 Research report · 12 sources</p>
          <ul className="mt-2 space-y-1.5 text-xs text-muted">
            <li className="flex items-center gap-2"><span className="text-ok">✓</span> Who can apply</li>
            <li className="flex items-center gap-2"><span className="text-ok">✓</span> Subsidy amount per kW</li>
            <li className="flex items-center gap-2"><span className="text-ok">✓</span> Step-by-step application</li>
            <li className="flex items-center gap-2"><span className="text-primary-2">●</span> Where sources disagree…</li>
          </ul>
        </div>
      </>
    ),
  },
  {
    id: "agents",
    tab: "Sahu Agents",
    title: "Your own assistants",
    body: "Make an agent for your work, with its own instructions, tools and files, and share it with your team.",
    screen: (
      <div className="grid gap-2.5 sm:grid-cols-2">
        {[
          ["🏨", "Hotel Kitchen Manager", "Recipes, stock, food cost"],
          ["🎓", "Exam Tutor", "Quizzes and step-by-step help"],
          ["⚖️", "Notice Drafter", "Formal letters in minutes"],
          ["📊", "Sales Analyst", "Reads your CSV, makes charts"],
        ].map(([e, n, d]) => (
          <div key={n} className="glass rounded-2xl p-3">
            <span className="text-xl">{e}</span>
            <p className="mt-1 text-sm font-medium">{n}</p>
            <p className="text-xs text-muted">{d}</p>
          </div>
        ))}
      </div>
    ),
  },
];

const DURATION = 6500;

/** Product tour: tabs with progress bars (auto-advance), a tilted app window, swipe and keyboard support. */
export function ShowcaseSlider() {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hover, setHover] = useState(false);
  const [reduced, setReduced] = useState(false);
  const startX = useRef<number | null>(null);
  const go = useCallback((n: number) => setI((n + SLIDES.length) % SLIDES.length), []);
  const running = !paused && !hover && !reduced;

  useEffect(() => setReduced(matchMedia("(prefers-reduced-motion: reduce)").matches), []);
  useEffect(() => {
    if (!running) return;
    const t = setTimeout(() => go(i + 1), DURATION);
    return () => clearTimeout(t);
  }, [i, running, go]);

  const slide = SLIDES[i]!;
  return (
    <div onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} onFocus={() => setHover(true)} onBlur={() => setHover(false)}>
      <div role="tablist" aria-label="Sahu features" className="mx-auto flex max-w-3xl gap-1 overflow-x-auto pb-2 [scrollbar-width:none]">
        {SLIDES.map((s, n) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            id={`tab-${s.id}`}
            aria-selected={n === i}
            aria-controls="showcase-panel"
            tabIndex={n === i ? 0 : -1}
            onClick={() => go(n)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                e.preventDefault();
                const next = (n + (e.key === "ArrowRight" ? 1 : SLIDES.length - 1)) % SLIDES.length;
                go(next);
                document.getElementById(`tab-${SLIDES[next]!.id}`)?.focus();
              }
            }}
            className={`relative min-w-max flex-1 rounded-full px-4 py-2 text-sm transition-colors ${n === i ? "bg-white/10 text-ink" : "text-muted hover:text-ink"}`}
          >
            {s.tab}
            {n === i && (
              <span aria-hidden className="absolute inset-x-4 bottom-0.5 h-0.5 overflow-hidden rounded-full bg-white/10">
                <span key={`${i}-${running}`} className={`block h-full bg-gradient-to-r from-primary to-primary-2 ${running ? "slide-progress" : "w-full"}`} style={{ animationDuration: `${DURATION}ms` }} />
              </span>
            )}
          </button>
        ))}
      </div>

      <div
        id="showcase-panel"
        role="tabpanel"
        aria-labelledby={`tab-${slide.id}`}
        className="mt-8 grid items-center gap-10 lg:grid-cols-[1fr_1.35fr]"
        onPointerDown={(e) => (startX.current = e.clientX)}
        onPointerUp={(e) => {
          if (startX.current === null) return;
          const dx = e.clientX - startX.current;
          startX.current = null;
          if (Math.abs(dx) > 50) go(i + (dx < 0 ? 1 : -1));
        }}
      >
        <div key={`text-${slide.id}`} className="slide-in text-center lg:text-left">
          <p className="text-sm font-medium tracking-wide text-primary-2 uppercase">{slide.tab}</p>
          <h3 className="mt-2 text-3xl font-semibold tracking-tight md:text-4xl">{slide.title}</h3>
          <p className="mt-3 text-lg text-muted">{slide.body}</p>
          <div className="mt-6 flex items-center justify-center gap-2 lg:justify-start">
            <button type="button" onClick={() => go(i - 1)} aria-label="Previous" className="glass grid size-10 place-items-center rounded-full hover:text-ink">
              <ChevronLeft className="size-5" aria-hidden />
            </button>
            <button type="button" onClick={() => go(i + 1)} aria-label="Next" className="glass grid size-10 place-items-center rounded-full hover:text-ink">
              <ChevronRight className="size-5" aria-hidden />
            </button>
            {!reduced && (
              <button type="button" onClick={() => setPaused((p) => !p)} aria-label={paused ? "Play slides" : "Pause slides"} className="glass grid size-10 place-items-center rounded-full hover:text-ink">
                {paused ? <Play className="size-4" aria-hidden /> : <Pause className="size-4" aria-hidden />}
              </button>
            )}
            <span className="ml-2 text-sm text-muted tabular-nums">
              {i + 1} / {SLIDES.length}
            </span>
          </div>
        </div>

        <div className="device-stage">
          <div className="device">
            <div className="flex items-center gap-1.5 border-b border-white/10 px-4 py-3">
              <span className="size-2.5 rounded-full bg-fail/70" />
              <span className="size-2.5 rounded-full bg-warn/70" />
              <span className="size-2.5 rounded-full bg-ok/70" />
              <span className="ml-3 text-xs text-muted">sahu-ai · {slide.tab}</span>
            </div>
            <div key={`screen-${slide.id}`} className="slide-in flex min-h-72 flex-col gap-3 p-5">
              {slide.screen}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
