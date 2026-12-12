"use client";

import { FileText, Globe } from "lucide-react";
import { useState } from "react";
import type { ChatSource, DocSource } from "@sahu/shared";

/** Favicon via our own server (/api/favicon); falls back to the site's first letter. */
export function Favicon({ domain, className = "size-4" }: { domain: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <span aria-hidden className={`grid shrink-0 place-items-center rounded bg-white/10 text-[10px] font-semibold uppercase ${className}`}>
        {domain.slice(0, 1)}
      </span>
    );
  }
  return (
    // Same-origin image from our API: plain <img> is fine (no next/image optimisation needed for 16px icons).
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/api/favicon?host=${encodeURIComponent(domain)}`}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
      className={`shrink-0 rounded ${className}`}
    />
  );
}

/** Source cards under a web-search answer (build prompt §4.2). */
export function SourceCards({ sources }: { sources: ChatSource[] }) {
  if (!sources.length) return null;
  return (
    <section aria-label="Sources" className="mt-3">
      <p className="mb-1.5 inline-flex items-center gap-1.5 text-xs font-medium text-muted">
        <Globe className="size-3.5" aria-hidden /> {sources.length} sources
      </p>
      <ol className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:thin]">
        {sources.map((s) => (
          <li key={s.n} id={`source-${s.n}`} className="w-52 shrink-0">
            <a
              href={s.url}
              target="_blank"
              rel="noopener noreferrer nofollow"
              title={s.title}
              className="flex h-full flex-col gap-1.5 rounded-2xl border border-white/10 bg-panel px-3 py-2.5 transition-colors hover:border-primary/40"
            >
              <span className="flex items-center gap-1.5 text-xs text-muted">
                <span className="grid size-4 shrink-0 place-items-center rounded-full bg-primary/25 text-[10px] font-semibold text-ink">
                  {s.n}
                </span>
                <Favicon domain={s.domain} className="size-3.5" />
                <span className="truncate">{s.domain}</span>
              </span>
              <span className="line-clamp-2 text-sm leading-snug">{s.title}</span>
            </a>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Document passages behind an answer (Phase 4): one card per file, listing the pages used. */
export function DocSourceCards({ sources }: { sources: DocSource[] }) {
  const files = new Map<string, { filename: string; pages: number[] }>();
  for (const s of sources) {
    const f = files.get(s.documentId) ?? { filename: s.filename, pages: [] };
    if (s.page !== null && !f.pages.includes(s.page)) f.pages.push(s.page);
    files.set(s.documentId, f);
  }
  if (!files.size) return null;
  return (
    <section aria-label="Documents" className="mt-3">
      <p className="mb-1.5 inline-flex items-center gap-1.5 text-xs font-medium text-muted">
        <FileText className="size-3.5" aria-hidden /> {files.size === 1 ? "1 document" : `${files.size} documents`}
      </p>
      <ul className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:thin]">
        {[...files].map(([id, f]) => (
          <li
            key={id}
            title={f.filename}
            className="flex w-52 shrink-0 flex-col gap-1 rounded-2xl border border-white/10 bg-panel px-3 py-2.5"
          >
            <span className="flex items-center gap-1.5 text-sm">
              <FileText className="size-4 shrink-0 text-primary-2" aria-hidden />
              <span className="truncate">{f.filename}</span>
            </span>
            {f.pages.length > 0 && (
              <span className="text-xs text-muted">
                {f.pages.length === 1 ? "Page" : "Pages"} {f.pages.sort((a, b) => a - b).join(", ")}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
