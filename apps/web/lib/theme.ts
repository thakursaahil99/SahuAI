/**
 * Theme model (build prompt §11.1): dark (default) · light (warm off-white) ·
 * AMOLED (pure black) · system · auto by time of day.
 *
 * The preference lives in localStorage so it applies before React loads (no
 * flash). Phase 6 Settings also saves it to the account, and copies it back
 * into localStorage on other devices.
 */

export const THEME_PREFERENCES = ["dark", "light", "amoled", "system", "auto"] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];
export type ResolvedTheme = "dark" | "light" | "amoled";

export const THEME_STORAGE_KEY = "sahu-theme";
export const DEFAULT_THEME: ThemePreference = "dark";

/** Browser status-bar / PWA title-bar colour per theme. */
export const THEME_COLORS: Record<ResolvedTheme, string> = {
  dark: "#0B0C16",
  light: "#F7F3EC",
  amoled: "#000000",
};

/** "auto": light from 07:00 to 18:59 local time, dark otherwise. */
export function isDaytime(hour: number): boolean {
  return hour >= 7 && hour < 19;
}

export function isThemePreference(v: unknown): v is ThemePreference {
  return typeof v === "string" && (THEME_PREFERENCES as readonly string[]).includes(v);
}

export function resolveTheme(pref: ThemePreference, env: { prefersLight: boolean; hour: number }): ResolvedTheme {
  switch (pref) {
    case "system":
      return env.prefersLight ? "light" : "dark";
    case "auto":
      return isDaytime(env.hour) ? "light" : "dark";
    default:
      return pref;
  }
}

/**
 * Inline <head> script: same logic as resolveTheme, duplicated as a string
 * because it must run before any bundle loads. Keep the two in sync (tested).
 */
export const THEME_BOOT_SCRIPT = `(function(){try{
var k=${JSON.stringify(THEME_STORAGE_KEY)},c=${JSON.stringify(THEME_COLORS)};
var p=localStorage.getItem(k)||${JSON.stringify(DEFAULT_THEME)};
var h=new Date().getHours();
var t=p==="system"?(matchMedia("(prefers-color-scheme: light)").matches?"light":"dark"):p==="auto"?(h>=7&&h<19?"light":"dark"):p;
if(!c[t])t="dark";
document.documentElement.dataset.theme=t;
var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content",c[t]);
}catch(e){document.documentElement.dataset.theme="dark";}})();`;
