"use client";

import { AlarmClock, BookOpenText, Bot, Check, PanelRight, Palette, Command, FileText, LogOut, MessageSquare, Pencil, Plus, Search, ShieldCheck, Trash2, X } from "lucide-react";
import { openCommandPalette } from "@/components/command/command-palette";
import { SESSION_HINT_KEY } from "@/lib/time";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { MAX_TITLE_CHARS, PRODUCT_NAME, type ConversationListItem } from "@sahu/shared";
import { apiFetch, errorMessage } from "./api-fetch";
import { useShell } from "./chat-shell";

/** Conversation sidebar: new chat, search, list with rename/delete, account + logout. */
export function Sidebar({ onClose }: { onClose?: () => void }) {
  const { user, conversations, features } = useShell();
  const pathname = usePathname();
  const activeId = pathname.startsWith("/chat/") ? pathname.slice("/chat/".length) : null;

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ConversationListItem[] | null>(null);
  const [searching, setSearching] = useState(false);

  // Server-side search (titles + message text), debounced.
  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setResults(null);
      return;
    }
    const ac = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await apiFetch(`/api/conversations?q=${encodeURIComponent(q)}`, { signal: ac.signal });
        if (res.ok) setResults(((await res.json()) as { conversations: ConversationListItem[] }).conversations);
      } catch {
        /* aborted or offline: keep the old results */
      } finally {
        if (!ac.signal.aborted) setSearching(false);
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      ac.abort();
    };
  }, [query]);

  // Show search hits with their latest local title (renames done meanwhile).
  const list = results ? results.map((r) => conversations.find((c) => c.id === r.id) ?? r) : conversations;

  return (
    <nav aria-label="Chats" className="flex h-full flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      <div className="flex items-center justify-between gap-2 px-3 py-3">
        <Link href="/" className="flex items-center gap-2 px-1 font-semibold">
          <span aria-hidden className="size-6 rounded-full bg-gradient-to-br from-primary to-primary-2" />
          {PRODUCT_NAME}
        </Link>
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Close sidebar" className="rounded-lg p-2 text-muted hover:text-ink">
            <X className="size-5" aria-hidden />
          </button>
        )}
      </div>

      <div className="space-y-2 px-3">
        <Link
          href="/chat"
          className="flex items-center gap-2 rounded-2xl bg-gradient-to-r from-primary/25 to-primary-2/15 px-3 py-2.5 text-sm font-medium ring-1 ring-primary/30 hover:ring-primary/60"
        >
          <Plus className="size-4" aria-hidden /> New chat
        </Link>
        <Link
          href="/documents"
          className="flex items-center gap-2 rounded-2xl px-3 py-2 text-sm text-muted ring-1 ring-white/5 hover:text-ink hover:ring-white/15"
        >
          <FileText className="size-4" aria-hidden /> Documents
        </Link>
        <Link
          href="/research"
          className="flex items-center gap-2 rounded-2xl px-3 py-2 text-sm text-muted ring-1 ring-white/5 hover:text-ink hover:ring-white/15"
        >
          <BookOpenText className="size-4" aria-hidden /> Deep Research
        </Link>
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              ["/agents", Bot, "Agents"],
              ["/canvas", PanelRight, "Canvas"],
              ["/tasks", AlarmClock, "Tasks"],
            ] as const
          ).map(([href, Icon, label]) => (
            <Link
              key={href}
              href={href}
              className="flex flex-col items-center gap-1 rounded-2xl px-2 py-2 text-xs text-muted ring-1 ring-white/5 hover:text-ink hover:ring-white/15"
            >
              <Icon className="size-4" aria-hidden /> {label}
            </Link>
          ))}
        </div>
        {features.imageGen && (
          <Link
            href="/images"
            className="flex items-center gap-2 rounded-2xl px-3 py-2 text-sm text-muted ring-1 ring-white/5 hover:text-ink hover:ring-white/15"
          >
            <Palette className="size-4" aria-hidden /> Images
          </Link>
        )}
        {user.role === "admin" && (
          <Link
            href="/admin"
            className="flex items-center gap-2 rounded-2xl px-3 py-2 text-sm text-muted ring-1 ring-white/5 hover:text-ink hover:ring-white/15"
          >
            <ShieldCheck className="size-4" aria-hidden /> Admin
          </Link>
        )}
        <label className="flex items-center gap-2 rounded-2xl bg-white/5 px-3 py-2 ring-1 ring-white/5 focus-within:ring-primary/40">
          <Search className="size-4 shrink-0 text-muted" aria-hidden />
          <span className="sr-only">Search chats</span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search chats…"
            className="w-full bg-transparent text-base outline-none placeholder:text-muted/70 md:text-sm"
          />
        </label>
      </div>

      <div className="mt-3 flex-1 overflow-y-auto px-2 pb-2">
        {list.length === 0 ? (
          <p className="px-3 py-6 text-center text-sm text-muted">
            {query.trim() ? (searching ? "Searching…" : "Nothing found 🤷") : "No chats yet. Ask your first question! ✨"}
          </p>
        ) : (
          <ul className="space-y-0.5">
            {list.map((c) => (
              <ConversationRow key={c.id} item={c} active={c.id === activeId} />
            ))}
          </ul>
        )}
      </div>

      <UserBox name={user.name} email={user.email} role={user.role} />
    </nav>
  );
}

function ConversationRow({ item, active }: { item: ConversationListItem; active: boolean }) {
  const { rename, remove } = useShell();
  const router = useRouter();
  const [mode, setMode] = useState<"view" | "edit" | "confirm" | "deleted">("view");
  const [draft, setDraft] = useState(item.title);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (mode === "edit") inputRef.current?.select();
  }, [mode]);

  const saveTitle = async () => {
    const title = draft.trim();
    setMode("view");
    if (!title || title === item.title) return;
    const before = item.title;
    rename(item.id, title); // optimistic
    const res = await apiFetch(`/api/conversations/${item.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title }),
    }).catch(() => null);
    if (!res?.ok) {
      rename(item.id, before);
      setError(res ? await errorMessage(res) : "Couldn't rename");
    }
  };

  const del = async () => {
    const res = await apiFetch(`/api/conversations/${item.id}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) {
      setMode("view");
      setError(res ? await errorMessage(res) : "Couldn't delete");
      return;
    }
    setMode("deleted");
    remove(item.id);
    if (active) router.push("/chat");
  };

  if (mode === "deleted") return null;

  if (mode === "edit") {
    return (
      <li className="flex items-center gap-1 rounded-xl bg-white/5 px-2 py-1.5">
        <input
          ref={inputRef}
          value={draft}
          maxLength={MAX_TITLE_CHARS}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void saveTitle();
            if (e.key === "Escape") setMode("view");
          }}
          aria-label="Chat name"
          className="min-w-0 flex-1 rounded-lg bg-transparent px-1 text-base outline-none ring-1 ring-primary/50 md:text-sm"
        />
        <IconButton label="Save" onClick={() => void saveTitle()}>
          <Check className="size-4" aria-hidden />
        </IconButton>
        <IconButton label="Cancel" onClick={() => setMode("view")}>
          <X className="size-4" aria-hidden />
        </IconButton>
      </li>
    );
  }

  if (mode === "confirm") {
    return (
      <li className="rounded-xl bg-fail/10 px-3 py-2 text-sm ring-1 ring-fail/30">
        <p className="truncate">Delete “{item.title}”?</p>
        <div className="mt-1.5 flex gap-2">
          <button type="button" onClick={() => void del()} className="rounded-lg bg-fail/80 px-2.5 py-1 text-xs font-medium text-white">
            Yes, delete
          </button>
          <button type="button" onClick={() => setMode("view")} className="rounded-lg px-2.5 py-1 text-xs text-muted hover:text-ink">
            No
          </button>
        </div>
      </li>
    );
  }

  return (
    <li>
      <div
        className={`group flex items-center gap-1 rounded-xl pr-1 transition-colors ${
          active ? "bg-white/10 text-ink" : "text-muted hover:bg-white/5 hover:text-ink"
        }`}
      >
        <Link
          href={`/chat/${item.id}`}
          aria-current={active ? "page" : undefined}
          className="flex min-w-0 flex-1 items-center gap-2 px-3 py-2 text-sm"
          title={item.title}
        >
          <MessageSquare className="size-4 shrink-0 opacity-60" aria-hidden />
          <span className="truncate">{item.title}</span>
        </Link>
        <div className="flex shrink-0 opacity-100 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100">
          <IconButton
            label="Rename"
            onClick={() => {
              setDraft(item.title);
              setError(null);
              setMode("edit");
            }}
          >
            <Pencil className="size-3.5" aria-hidden />
          </IconButton>
          <IconButton label="Delete" onClick={() => setMode("confirm")}>
            <Trash2 className="size-3.5" aria-hidden />
          </IconButton>
        </div>
      </div>
      {error && (
        <p role="alert" className="px-3 pb-1 text-xs text-fail">
          {error}
        </p>
      )}
    </li>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="rounded-lg p-1.5 text-muted hover:bg-white/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-primary"
    >
      {children}
    </button>
  );
}

function UserBox({ name, email, role }: { name: string; email: string; role: string }) {
  const [busy, setBusy] = useState(false);
  const logout = async () => {
    setBusy(true);
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
    try {
      localStorage.removeItem(SESSION_HINT_KEY); // stop public pages from trying to resume
    } catch {
      /* ignore */
    }
    window.location.assign("/login");
  };
  return (
    <div className="flex items-center gap-2 border-t border-white/5 px-3 py-3">
      <span
        aria-hidden
        className="grid size-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-primary/60 to-primary-2/60 text-sm font-semibold uppercase"
      >
        {name.slice(0, 1)}
      </span>
      <Link href="/settings" title="Settings" className="min-w-0 flex-1 rounded-lg hover:opacity-80">
        <p className="truncate text-sm font-medium">
          {name} {role === "admin" && <span className="ml-1 rounded-full bg-accent/15 px-1.5 py-0.5 text-[10px] text-accent">admin</span>}
        </p>
        <p className="truncate text-xs text-muted">{email}</p>
      </Link>
      <button
        type="button"
        onClick={openCommandPalette}
        aria-label="Command palette (Ctrl K)"
        title="Command palette (Ctrl K)"
        className="rounded-lg p-2 text-muted hover:bg-white/5 hover:text-ink"
      >
        <Command className="size-4" aria-hidden />
      </button>
      <button
        type="button"
        onClick={() => void logout()}
        disabled={busy}
        aria-label="Logout"
        title="Logout"
        className="rounded-lg p-2 text-muted hover:bg-white/5 hover:text-ink disabled:opacity-50"
      >
        <LogOut className="size-4" aria-hidden />
      </button>
    </div>
  );
}
