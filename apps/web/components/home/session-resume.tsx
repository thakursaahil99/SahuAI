"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { SESSION_HINT_KEY } from "@/lib/time";

/**
 * The access cookie lives 15 minutes; the refresh cookie is only sent to
 * /api/auth, so a server-rendered public page can't tell a returning user from
 * a visitor. If this browser was logged in before, renew the session once and
 * re-render as the dashboard. Visitors never trigger a request (no 401 noise).
 */
export function SessionResume() {
  const router = useRouter();
  useEffect(() => {
    let hint: string | null = null;
    try {
      hint = localStorage.getItem(SESSION_HINT_KEY);
    } catch {
      return;
    }
    if (hint !== "1") return;
    void fetch("/api/auth/refresh", { method: "POST" }).then((r) => {
      if (r.ok) router.refresh();
      else localStorage.removeItem(SESSION_HINT_KEY); // logged out meanwhile
    });
  }, [router]);
  return null;
}

/** Drop this on logged-in pages to mark the browser as having a session. */
export function SessionHint() {
  useEffect(() => {
    try {
      localStorage.setItem(SESSION_HINT_KEY, "1");
    } catch {
      /* ignore */
    }
  }, []);
  return null;
}
