import { describe, expect, it } from "vitest";
import { firstName, greetingFor } from "./greeting";
import { relativeTime } from "./time";

describe("relativeTime", () => {
  const now = new Date(2026, 11, 11, 15, 0, 0); // 11 Dec 2026, 15:00 local
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();

  it("covers seconds, minutes and hours today", () => {
    expect(relativeTime(ago(20_000), now)).toBe("just now");
    expect(relativeTime(ago(5 * 60_000), now)).toBe("5 min ago");
    expect(relativeTime(ago(3 * 3_600_000), now)).toBe("3 h ago");
  });

  it("says yesterday for yesterday even if under 24 hours ago", () => {
    expect(relativeTime(new Date(2026, 11, 10, 23, 30).toISOString(), now)).toBe("yesterday");
    expect(relativeTime(new Date(2026, 11, 10, 9, 0).toISOString(), now)).toBe("yesterday");
  });

  it("uses days within a week, then a date", () => {
    expect(relativeTime(new Date(2026, 11, 7, 12).toISOString(), now)).toBe("4 days ago");
    expect(relativeTime(new Date(2026, 10, 2, 12).toISOString(), now)).toMatch(/2 Nov/);
    expect(relativeTime(new Date(2025, 10, 2, 12).toISOString(), now)).toMatch(/2025/);
  });

  it("never goes negative for clock skew, and ignores garbage", () => {
    expect(relativeTime(new Date(now.getTime() + 60_000).toISOString(), now)).toBe("just now");
    expect(relativeTime("not a date", now)).toBe("");
  });
});

describe("greeting", () => {
  it("follows the time of day", () => {
    expect(greetingFor(3)).toMatch(/late/);
    expect(greetingFor(8)).toBe("Good morning");
    expect(greetingFor(13)).toBe("Hello");
    expect(greetingFor(18)).toBe("Good evening");
    expect(greetingFor(22)).toBe("Good night");
  });
  it("takes the first name", () => {
    expect(firstName("  Sahil Thakur ")).toBe("Sahil");
  });
});
