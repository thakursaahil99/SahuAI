"use client";

import { useEffect, useState } from "react";
import { OpenInCanvasButton } from "@/components/canvas/open-button";
import { CopyButton } from "./copy-button";

/**
 * Fenced code block with Shiki highlighting. Shiki (and each language grammar)
 * is loaded lazily from our own bundle the first time a code block appears,
 * so it doesn't weigh down the initial page. No CDN involved.
 */
export function CodeBlock({ code, lang }: { code: string; lang?: string }) {
  // Remember which code the HTML belongs to, so a still-streaming block never shows stale lines.
  const [highlighted, setHighlighted] = useState<{ code: string; html: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    // Debounce: while tokens stream in, re-highlight only after a short pause.
    const timer = setTimeout(async () => {
      try {
        const { codeToHtml, bundledLanguages } = await import("shiki/bundle/web");
        const language = lang && lang in bundledLanguages ? lang : "text";
        const html = await codeToHtml(code, { lang: language, theme: "github-dark" });
        if (!cancelled) setHighlighted({ code, html });
      } catch {
        /* fall back to plain text */
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [code, lang]);

  return (
    <div className="code-block my-3 overflow-hidden rounded-2xl border border-white/10 bg-[#24292e]">
      <div className="flex items-center justify-between border-b border-white/10 px-3 py-1">
        <span className="font-mono text-xs text-muted">{lang || "text"}</span>
        <span className="flex items-center">
          <OpenInCanvasButton text={code} language={lang} compact />
          <CopyButton text={code} label="Copy code" />
        </span>
      </div>
      {highlighted?.code === code ? (
        // Shiki escapes the code itself; its output is safe HTML.
        <div className="overflow-x-auto text-sm" dangerouslySetInnerHTML={{ __html: highlighted.html }} />
      ) : (
        <pre className="overflow-x-auto p-4 text-sm">
          <code>{code}</code>
        </pre>
      )}
    </div>
  );
}
