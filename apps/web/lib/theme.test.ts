import { describe, expect, it } from "vitest";
import { THEME_BOOT_SCRIPT, THEME_COLORS, THEME_PREFERENCES, resolveTheme, type ResolvedTheme } from "./theme";

/** Runs the inline <head> script against a fake browser and returns what it set. */
function runBootScript(stored: string | null, prefersLight: boolean, hour: number) {
  const html = { dataset: {} as Record<string, string> };
  let metaColor = "";
  const RealDate = Date;
  const FakeDate = class extends RealDate {
    override getHours() {
      return hour;
    }
  };
  const fn = new Function("localStorage", "matchMedia", "document", "Date", THEME_BOOT_SCRIPT);
  fn(
    { getItem: () => stored },
    () => ({ matches: prefersLight }),
    {
      documentElement: html,
      querySelector: () => ({ setAttribute: (_: string, v: string) => (metaColor = v) }),
    },
    FakeDate,
  );
  return { theme: html.dataset.theme as ResolvedTheme, metaColor };
}

describe("resolveTheme", () => {
  it("maps fixed themes to themselves", () => {
    for (const t of ["dark", "light", "amoled"] as const) {
      expect(resolveTheme(t, { prefersLight: true, hour: 12 })).toBe(t);
    }
  });

  it("follows the OS for system, and the clock for auto", () => {
    expect(resolveTheme("system", { prefersLight: true, hour: 23 })).toBe("light");
    expect(resolveTheme("system", { prefersLight: false, hour: 12 })).toBe("dark");
    expect(resolveTheme("auto", { prefersLight: false, hour: 7 })).toBe("light");
    expect(resolveTheme("auto", { prefersLight: true, hour: 18 })).toBe("light");
    expect(resolveTheme("auto", { prefersLight: true, hour: 19 })).toBe("dark");
    expect(resolveTheme("auto", { prefersLight: true, hour: 3 })).toBe("dark");
  });
});

describe("THEME_BOOT_SCRIPT", () => {
  it("agrees with resolveTheme for every preference, OS setting and hour", () => {
    for (const pref of THEME_PREFERENCES) {
      for (const prefersLight of [true, false]) {
        for (const hour of [0, 6, 7, 12, 18, 19, 23]) {
          const expected = resolveTheme(pref, { prefersLight, hour });
          const got = runBootScript(pref, prefersLight, hour);
          expect(got.theme, `${pref} light=${prefersLight} h=${hour}`).toBe(expected);
          expect(got.metaColor).toBe(THEME_COLORS[expected]);
        }
      }
    }
  });

  it("falls back to dark for missing or garbage values", () => {
    expect(runBootScript(null, true, 12).theme).toBe("dark");
    expect(runBootScript("purple", true, 12).theme).toBe("dark");
  });
});
