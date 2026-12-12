"use client";

import { useEffect } from "react";

/**
 * Registers /sw.js in production builds only. In `next dev` a service worker
 * would cache hot-reload chunks and cause confusing stale pages, so we also
 * remove any leftover registration there.
 */
export function PwaRegister() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    if (process.env.NODE_ENV !== "production") {
      void navigator.serviceWorker.getRegistrations().then((regs) => regs.forEach((r) => void r.unregister()));
      return;
    }
    const register = () => void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    // Don't compete with the first page load for bandwidth.
    if (document.readyState === "complete") register();
    else window.addEventListener("load", register, { once: true });
  }, []);
  return null;
}
