"use client";

import { Bell } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "@/components/chat/api-fetch";
import { relativeTime } from "@/lib/time";

interface Item {
  id: string;
  title: string;
  body: string;
  url: string | null;
  read: boolean;
  createdAt: string;
}

/** 🔔 In-app notifications (research ready, scheduled task results…). Polls every minute. */
export function NotificationBell() {
  const [data, setData] = useState<{ unread: number; items: Item[] }>({ unread: 0, items: [] });
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const res = await apiFetch("/api/notifications").catch(() => null);
    if (res?.ok) setData((await res.json()) as typeof data);
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 60_000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (next && data.unread > 0) {
      await apiFetch("/api/notifications", { method: "POST" }).catch(() => undefined);
      setData((d) => ({ unread: 0, items: d.items }));
    }
  };

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => void toggle()}
        aria-label={data.unread ? `Notifications (${data.unread} new)` : "Notifications"}
        aria-expanded={open}
        className="relative rounded-full p-2 text-muted hover:text-ink"
      >
        <Bell className="size-5" aria-hidden />
        {data.unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 grid min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] font-semibold text-white">
            {data.unread > 9 ? "9+" : data.unread}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 z-40 mt-2 w-80 max-w-[90vw] rounded-2xl border border-white/10 bg-panel p-2 shadow-xl">
          {data.items.length === 0 ? (
            <p className="p-3 text-sm text-muted">No notifications yet.</p>
          ) : (
            <ul className="max-h-96 overflow-y-auto">
              {data.items.map((n) => {
                const inner = (
                  <>
                    <span className="block text-sm font-medium">{n.title}</span>
                    <span className="block text-xs text-muted">{n.body}</span>
                    <span className="block text-[11px] text-muted">{relativeTime(n.createdAt)}</span>
                  </>
                );
                return (
                  <li key={n.id}>
                    {n.url ? (
                      <Link href={n.url} onClick={() => setOpen(false)} className="block rounded-xl p-2 hover:bg-white/5">
                        {inner}
                      </Link>
                    ) : (
                      <div className="p-2">{inner}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
