"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import type { AgentInfo } from "@sahu/shared";
import { listDocuments } from "@/components/documents/client";
import { menuAt, menuItems, type ComposerFeatures, type MentionSources } from "@/lib/composer/commands";
import { apiFetch } from "./api-fetch";

const NONE: MentionSources = { documents: [], agents: [] };

/** The "/" and "@" suggestions above the chat box. Documents and agents are loaded at the first "@". */
export function useComposerMenu(o: { text: string; setText: (t: string) => void; box: RefObject<HTMLTextAreaElement | null>; features?: ComposerFeatures }) {
  const { text, setText, box, features } = o;
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [closedAt, setClosedAt] = useState<string | null>(null);
  const [sources, setSources] = useState(NONE);
  const loading = useRef<Promise<MentionSources> | null>(null);

  const load = useCallback(() => {
    loading.current ??= Promise.all([
      listDocuments().catch(() => []),
      apiFetch("/api/agents")
        .then(async (r) => (r.ok ? ((await r.json()) as { agents: AgentInfo[] }).agents : []))
        .catch(() => []),
    ]).then(([docs, agents]) => {
      const next = {
        documents: docs.filter((d) => d.status === "ready").map((d) => ({ id: d.id, filename: d.filename })),
        agents: agents.map((a) => ({ id: a.id, name: a.name, emoji: a.emoji })),
      };
      setSources(next);
      // Files uploaded later should show up too: ask again next time.
      setTimeout(() => (loading.current = null), 30_000);
      return next;
    });
    return loading.current;
  }, []);

  const state = useMemo(() => (features ? menuAt(text, Math.min(caret, text.length)) : null), [features, text, caret]);
  const mentioning = state?.kind === "mention";
  useEffect(() => {
    if (mentioning) void load();
  }, [mentioning, load]);

  const items = state && features && closedAt !== text ? menuItems(state, sources, features) : [];
  const open = items.length > 0;
  const index = Math.min(active, items.length - 1);

  const pick = (i: number) => {
    const item = items[i];
    if (!item || !state) return;
    const next = text.slice(0, state.start) + item.insert + text.slice(state.end).replace(/^ /, "");
    const at = state.start + item.insert.length;
    setText(next);
    setCaret(at);
    setActive(0);
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(at, at);
    });
  };

  /** True = the key was used by the menu. */
  const onKeyDown = (e: KeyboardEvent): boolean => {
    if (!open || e.nativeEvent.isComposing) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") setActive((index + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length);
    else if (e.key === "Enter" || e.key === "Tab") pick(index);
    else if (e.key === "Escape") setClosedAt(text);
    else return false;
    e.preventDefault();
    return true;
  };

  return {
    onKeyDown,
    onCaret: (n: number) => setCaret(n),
    /** Documents and agents named in this text; waits for the lists when there is an "@". */
    sourcesFor: (t: string) => (/(^|\s)@/.test(t) ? load() : Promise.resolve(NONE)),
    inputProps: open ? { "aria-expanded": true, "aria-controls": "composer-menu", "aria-activedescendant": `composer-menu-${index}` } : { "aria-expanded": false },
    menu: open && (
      <ul id="composer-menu" role="listbox" aria-label="Suggestions" className="absolute inset-x-0 bottom-full z-20 mb-2 max-h-72 overflow-y-auto rounded-2xl border border-white/10 bg-bg p-1 shadow-2xl">
        {items.map((it, i) => (
          <li
            key={it.key}
            id={`composer-menu-${i}`}
            role="option"
            aria-selected={i === index}
            // mousedown, not click: the text box keeps the focus.
            onMouseDown={(e) => {
              e.preventDefault();
              pick(i);
            }}
            onMouseEnter={() => setActive(i)}
            className={`flex cursor-pointer items-baseline gap-2 rounded-xl px-3 py-2 text-sm ${i === index ? "bg-white/10" : ""}`}
          >
            <span aria-hidden>{it.icon}</span>
            <span className="max-w-[55%] shrink-0 truncate font-medium">{it.label}</span>
            <span className="truncate text-xs text-muted">{it.hint}</span>
          </li>
        ))}
      </ul>
    ),
  };
}
