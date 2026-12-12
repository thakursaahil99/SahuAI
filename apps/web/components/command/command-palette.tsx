"use client";

import { Activity, FileText, Home, MessageSquare, Moon, Plus, Search, Settings, Sun, SunMoon, Monitor, Contrast } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ComponentType } from "react";
import type { ConversationListItem } from "@sahu/shared";
import { useI18n } from "@/components/i18n/i18n-provider";
import { useTheme } from "@/components/theme/theme-provider";
import type { MessageKey } from "@/lib/i18n/messages";
import type { ThemePreference } from "@/lib/theme";
import { relativeTime } from "@/lib/time";

const OPEN_EVENT = "sahu:open-command-palette";

/** Open the palette from any button (it also opens with Ctrl/Cmd + K). */
export function openCommandPalette(): void {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

type Icon = ComponentType<{ className?: string; "aria-hidden"?: boolean }>;

interface PaletteItem {
  id: string;
  group: "actions" | "theme" | "chats";
  label: string;
  hint?: string;
  keywords?: string;
  icon: Icon;
  run: () => void;
}

const THEMES: { pref: ThemePreference; label: MessageKey; hint: MessageKey; icon: Icon }[] = [
  { pref: "dark", label: "theme.dark", hint: "theme.darkHint", icon: Moon },
  { pref: "light", label: "theme.light", hint: "theme.lightHint", icon: Sun },
  { pref: "amoled", label: "theme.amoled", hint: "theme.amoledHint", icon: Contrast },
  { pref: "system", label: "theme.system", hint: "theme.systemHint", icon: Monitor },
  { pref: "auto", label: "theme.auto", hint: "theme.autoHint", icon: SunMoon },
];

const GROUP_LABEL: Record<PaletteItem["group"], MessageKey> = {
  actions: "cmd.group.actions",
  theme: "cmd.group.theme",
  chats: "cmd.group.chats",
};

/** Global command palette (build prompt §11.7). Mounted once in the root layout. */
export function CommandPalette() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_EVENT, onOpen);
    };
  }, []);

  return open ? <PaletteDialog onClose={() => setOpen(false)} /> : null;
}

function PaletteDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const { preference, setPreference } = useTheme();
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [chats, setChats] = useState<ConversationListItem[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();

  // Return focus to whatever was focused before opening.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();
    return () => previous?.focus?.();
  }, []);

  // Recent chats when empty, server-side search otherwise. Logged-out → 401 → no chats.
  useEffect(() => {
    const ac = new AbortController();
    const q = query.trim();
    const timer = setTimeout(
      async () => {
        try {
          const url = q ? `/api/conversations?q=${encodeURIComponent(q)}&limit=8` : "/api/conversations?limit=6";
          const res = await fetch(url, { signal: ac.signal });
          setChats(res.ok ? ((await res.json()) as { conversations: ConversationListItem[] }).conversations : []);
        } catch {
          /* aborted / offline */
        }
      },
      q ? 200 : 0,
    );
    return () => {
      clearTimeout(timer);
      ac.abort();
    };
  }, [query]);

  const go = useCallback(
    (href: string) => {
      onClose();
      router.push(href);
    },
    [onClose, router],
  );

  const items = useMemo<PaletteItem[]>(() => {
    const actions: PaletteItem[] = [
      { id: "new", group: "actions", label: t("cmd.newChat"), keywords: "new chat start", icon: Plus, run: () => go("/chat") },
      { id: "home", group: "actions", label: t("cmd.home"), keywords: "dashboard ghar", icon: Home, run: () => go("/") },
      { id: "documents", group: "actions", label: t("cmd.documents"), keywords: "pdf docx files upload knowledge", icon: FileText, run: () => go("/documents") },
      { id: "settings", group: "actions", label: t("cmd.settings"), keywords: "profile account memory", icon: Settings, run: () => go("/settings") },
      { id: "status", group: "actions", label: t("cmd.status"), keywords: "health server", icon: Activity, run: () => go("/status") },
      ...THEMES.map<PaletteItem>((th) => ({
        id: `theme-${th.pref}`,
        group: "theme",
        label: `${t(th.label)} · ${t(th.hint)}`,
        hint: preference === th.pref ? t("cmd.current") : undefined,
        keywords: "theme mode color rang",
        icon: th.icon,
        run: () => {
          setPreference(th.pref);
          onClose();
        },
      })),
    ];
    const q = query.trim().toLowerCase();
    const matched = q ? actions.filter((a) => `${a.label} ${a.keywords ?? ""}`.toLowerCase().includes(q)) : actions;
    const chatItems = chats.map<PaletteItem>((c) => ({
      id: `chat-${c.id}`,
      group: "chats",
      label: c.title,
      hint: relativeTime(c.updatedAt, undefined, t),
      icon: MessageSquare,
      run: () => go(`/chat/${c.id}`),
    }));
    // While searching, chats matter most; otherwise actions first.
    return q ? [...chatItems, ...matched] : [...matched, ...chatItems];
  }, [query, chats, preference, setPreference, go, onClose, t]);

  useEffect(() => setActive(0), [query]);
  const clamped = Math.min(active, Math.max(items.length - 1, 0));

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (items.length ? (i + 1) % items.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      items[clamped]?.run();
    }
  };

  // Keep the highlighted row visible.
  useEffect(() => {
    document.getElementById(`${listId}-${clamped}`)?.scrollIntoView({ block: "nearest" });
  }, [clamped, listId]);

  let lastGroup: string | null = null;

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center px-3 pt-[12vh]" role="dialog" aria-modal="true" aria-label="Command palette">
      <button type="button" aria-label={t("cmd.close")} tabIndex={-1} className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-xl overflow-hidden rounded-3xl border border-white/10 bg-panel shadow-2xl backdrop-blur-xl" onKeyDown={onKeyDown}>
        <div className="flex items-center gap-3 border-b border-white/10 px-4">
          <Search className="size-5 shrink-0 text-muted" aria-hidden />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("cmd.placeholder")}
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={items.length ? `${listId}-${clamped}` : undefined}
            aria-autocomplete="list"
            className="h-14 w-full bg-transparent text-base outline-none placeholder:text-muted/70"
          />
          <kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[11px] text-muted">Esc</kbd>
        </div>
        <ul id={listId} role="listbox" aria-label="Results" className="max-h-[50vh] overflow-y-auto p-2">
          {items.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted">{t("cmd.empty")}</li>}
          {items.map((item, i) => {
            const header = item.group !== lastGroup ? item.group : null;
            lastGroup = item.group;
            const Icon = item.icon;
            return (
              <li key={item.id} role="presentation">
                {header && <div className="px-3 pt-2 pb-1 text-xs font-medium text-muted">{t(GROUP_LABEL[header])}</div>}
                <div
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === clamped}
                  onMouseMove={() => setActive(i)}
                  onClick={item.run}
                  className={`flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-sm ${
                    i === clamped ? "bg-primary/15 text-ink" : "text-ink/90"
                  }`}
                >
                  <Icon className="size-4 shrink-0 text-muted" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {item.hint && <span className="shrink-0 text-xs text-muted">{item.hint}</span>}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
