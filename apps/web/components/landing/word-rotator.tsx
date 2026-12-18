"use client";

import { useEffect, useState } from "react";

/** Headline word that slides through a few endings. The first word is server-rendered; screen readers get one stable phrase. */
export function WordRotator({ words, interval = 2600 }: { words: string[]; interval?: number }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setI((n) => (n + 1) % words.length), interval);
    return () => clearInterval(t);
  }, [words.length, interval]);

  return (
    <span className="word-rotator" aria-hidden>
      {words.map((w, n) => (
        <span key={w} className={`text-gradient ${n === i ? "is-on" : n === (i + words.length - 1) % words.length ? "is-out" : ""}`}>
          {w}
        </span>
      ))}
      {/* Sizes the box to the longest word, so the line never jumps. */}
      <span className="word-sizer">{words.reduce((a, b) => (b.length > a.length ? b : a))}</span>
    </span>
  );
}
