"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  DEFAULT_THEME,
  THEME_COLORS,
  THEME_STORAGE_KEY,
  isThemePreference,
  resolveTheme,
  type ResolvedTheme,
  type ThemePreference,
} from "@/lib/theme";

interface ThemeContext {
  preference: ThemePreference;
  resolved: ResolvedTheme;
  setPreference: (p: ThemePreference) => void;
}

const Ctx = createContext<ThemeContext | null>(null);

export function useTheme(): ThemeContext {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useTheme must be used inside <ThemeProvider>");
  return ctx;
}

function readPreference(): ThemePreference {
  try {
    const v = localStorage.getItem(THEME_STORAGE_KEY);
    return isThemePreference(v) ? v : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

function currentEnv() {
  return { prefersLight: matchMedia("(prefers-color-scheme: light)").matches, hour: new Date().getHours() };
}

function apply(theme: ResolvedTheme) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLORS[theme]);
}

/**
 * Keeps <html data-theme> in sync with the user's preference. The inline boot
 * script already set it before hydration; this takes over afterwards and
 * follows OS changes ("system") and the clock ("auto").
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  // Start from the default on the server; the real value is read on mount.
  const [preference, setPref] = useState<ThemePreference>(DEFAULT_THEME);
  const [resolved, setResolved] = useState<ResolvedTheme>("dark");

  const refresh = useCallback((pref: ThemePreference) => {
    const r = resolveTheme(pref, currentEnv());
    setResolved(r);
    apply(r);
  }, []);

  useEffect(() => {
    const p = readPreference();
    setPref(p);
    refresh(p);
  }, [refresh]);

  // Follow the OS setting and the time of day while the app stays open.
  useEffect(() => {
    if (preference !== "system" && preference !== "auto") return;
    const mq = matchMedia("(prefers-color-scheme: light)");
    const onChange = () => refresh(preference);
    mq.addEventListener("change", onChange);
    const timer = preference === "auto" ? setInterval(onChange, 60_000) : undefined;
    return () => {
      mq.removeEventListener("change", onChange);
      clearInterval(timer);
    };
  }, [preference, refresh]);

  // Other tabs changing the theme.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === THEME_STORAGE_KEY && isThemePreference(e.newValue)) {
        setPref(e.newValue);
        refresh(e.newValue);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [refresh]);

  const setPreference = useCallback(
    (p: ThemePreference) => {
      try {
        localStorage.setItem(THEME_STORAGE_KEY, p);
      } catch {
        /* private mode: still apply for this session */
      }
      setPref(p);
      refresh(p);
    },
    [refresh],
  );

  const value = useMemo(() => ({ preference, resolved, setPreference }), [preference, resolved, setPreference]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
