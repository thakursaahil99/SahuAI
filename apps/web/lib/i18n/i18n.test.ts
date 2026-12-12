import { describe, expect, it } from "vitest";
import { greetingKey } from "@/lib/greeting";
import { relativeTime } from "@/lib/time";
import { LANGS, MESSAGES, isLang, translator, type MessageKey } from "./messages";

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("UI translations", () => {
  const keys = Object.keys(MESSAGES.hinglish) as MessageKey[];

  it("every language has every key, none empty, with the same {placeholders}", () => {
    for (const lang of LANGS) {
      for (const key of keys) {
        const s = MESSAGES[lang][key];
        expect(s?.trim(), `${lang}.${key}`).toBeTruthy();
        expect(placeholders(s), `${lang}.${key}`).toEqual(placeholders(MESSAGES.hinglish[key]));
      }
      expect(Object.keys(MESSAGES[lang]).sort()).toEqual([...keys].sort());
    }
  });

  it("Hindi strings are actually in Devanagari", () => {
    expect(MESSAGES.hi["home.recent"]).toMatch(/[ऀ-ॿ]/);
    expect(MESSAGES.hi[greetingKey(8)]).toBe("शुभ प्रभात");
  });

  it("fills placeholders", () => {
    expect(translator("en")("set.forgetAllConfirm", { count: 3 })).toBe("Sure? All 3 facts will be deleted.");
    expect(translator("hinglish")("time.min", { n: 5 })).toBe("5 min pehle");
  });

  it("localises relative time", () => {
    const now = new Date(2026, 11, 11, 15, 0);
    const fiveMin = new Date(now.getTime() - 5 * 60_000).toISOString();
    expect(relativeTime(fiveMin, now)).toBe("5 min ago");
    expect(relativeTime(fiveMin, now, translator("hinglish"))).toBe("5 min pehle");
    expect(relativeTime(fiveMin, now, translator("hi"))).toBe("5 मिनट पहले");
  });

  it("validates cookie values", () => {
    expect(isLang("hi")).toBe(true);
    expect(isLang("fr")).toBe(false);
    expect(isLang(undefined)).toBe(false);
  });
});
