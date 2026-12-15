import { describe, expect, it } from "vitest";
import { registerGeneration, stopGeneration, unregisterGeneration } from "./active";

describe("running answers (Stop button)", () => {
  it("only the owner can stop an answer, and only while it runs", () => {
    const ac = new AbortController();
    registerGeneration("m1", "alice", ac);
    expect(stopGeneration("m1", "mallory")).toBe(false);
    expect(ac.signal.aborted).toBe(false);
    expect(stopGeneration("m1", "alice")).toBe(true);
    expect(ac.signal.aborted).toBe(true);
    expect(stopGeneration("m1", "alice")).toBe(false); // already stopped
  });

  it("a finished answer can't be stopped", () => {
    const ac = new AbortController();
    registerGeneration("m2", "bob", ac);
    unregisterGeneration("m2");
    expect(stopGeneration("m2", "bob")).toBe(false);
    expect(ac.signal.aborted).toBe(false);
  });
});
