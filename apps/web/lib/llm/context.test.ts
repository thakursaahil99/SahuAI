import { describe, expect, it } from "vitest";
import { estimateTokens, fitToContext } from "./context";
import type { LLMMessage } from "./types";

const turn = (i: number, size = 300): LLMMessage[] => [
  { role: "user", content: `q${i} ` + "a".repeat(size) },
  { role: "assistant", content: `a${i} ` + "b".repeat(size) },
];

describe("estimateTokens", () => {
  it("counts Devanagari as more expensive than Latin text", () => {
    expect(estimateTokens("नमस्ते दुनिया")).toBeGreaterThan(estimateTokens("namaste duniya"));
    expect(estimateTokens("")).toBe(0);
  });
});

describe("fitToContext", () => {
  it("keeps everything when it fits", () => {
    const history = [...turn(1), ...turn(2)];
    const r = fitToContext({ system: "sys", history, user: "hi", numCtx: 8192, reserveForOutput: 2048 });
    expect(r.dropped).toBe(0);
    expect(r.messages.map((m) => m.role)).toEqual(["system", "user", "assistant", "user", "assistant", "user"]);
    expect(r.messages.at(-1)).toEqual({ role: "user", content: "hi" });
  });

  it("drops the oldest turns first and stays within budget", () => {
    const history = Array.from({ length: 30 }, (_, i) => turn(i, 1000)).flat();
    const r = fitToContext({ system: "sys", history, user: "latest", numCtx: 8192, reserveForOutput: 2048 });
    expect(r.dropped).toBeGreaterThan(0);
    expect(r.estimatedTokens).toBeLessThanOrEqual(8192 - 2048);
    // The newest turn survives, the oldest doesn't.
    expect(r.messages.some((m) => m.content.startsWith("a29 "))).toBe(true);
    expect(r.messages.some((m) => m.content.startsWith("q0 "))).toBe(false);
  });

  it("never starts the kept history with an orphaned assistant reply", () => {
    const history = Array.from({ length: 30 }, (_, i) => turn(i, 1000)).flat();
    for (const numCtx of [3000, 4000, 5000, 6000, 8192]) {
      const r = fitToContext({ system: "s", history, user: "u", numCtx, reserveForOutput: 1024 });
      expect(r.messages[1]?.role).toBe("user");
    }
  });

  it("still sends system + user when history cannot fit at all", () => {
    const r = fitToContext({ system: "s", history: turn(1, 50_000), user: "u", numCtx: 4096, reserveForOutput: 1024 });
    expect(r.messages).toEqual([
      { role: "system", content: "s" },
      { role: "user", content: "u" },
    ]);
    expect(r.dropped).toBe(2);
  });
});
