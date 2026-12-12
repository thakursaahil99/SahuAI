"use client";

import { useEffect } from "react";

/**
 * Decorative animations (aurora, Sahu Orb) start paused and only begin once the
 * page has loaded and the browser is idle (adds `motion-ready` to <html>; see
 * themes.css). On a slow phone their per-frame work otherwise competes with
 * loading — Lighthouse measured ~1 s of extra main-thread blocking on the home
 * page. People with "reduce motion" never get them at all.
 */
export function MotionReady() {
  useEffect(() => {
    const go = () => document.documentElement.classList.add("motion-ready");
    const start = () => {
      if ("requestIdleCallback" in window) window.requestIdleCallback(go, { timeout: 2500 });
      else setTimeout(go, 1200);
    };
    if (document.readyState === "complete") start();
    else window.addEventListener("load", start, { once: true });
  }, []);
  return null;
}
