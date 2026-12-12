import { describe, expect, it } from "vitest";
import { createThinkFilter } from "./think-filter";

function run(chunks: string[]): string {
  const f = createThinkFilter();
  return chunks.map((c) => f.push(c)).join("") + f.flush();
}

describe("think filter", () => {
  it("passes normal text through untouched", () => {
    expect(run(["Namaste ", "Sahil! ", "a < b && c > d"])).toBe("Namaste Sahil! a < b && c > d");
  });

  it("removes a think block and the blank lines after it", () => {
    expect(run(["<think>\nuser wants hi\n</think>\n\nHello!"])).toBe("Hello!");
  });

  it("removes the empty think block Qwen3 emits in no-think mode", () => {
    expect(run(["<think>\n\n</think>\n\n", "Main Sahu AI hoon."])).toBe("Main Sahu AI hoon.");
  });

  it("handles tags split across chunks at every position", () => {
    const text = "Pehle <think>secret plan</think>\n\nJawab: 42";
    for (let i = 1; i < text.length; i++) {
      expect(run([text.slice(0, i), text.slice(i)])).toBe("Pehle Jawab: 42");
    }
    expect(run(text.split(""))).toBe("Pehle Jawab: 42");
  });

  it("keeps a lone '<' that is not a think tag", () => {
    expect(run(["x <", "b> y"])).toBe("x <b> y");
    expect(run(["ends with <"])).toBe("ends with <");
  });

  it("drops an unclosed think block at the end", () => {
    expect(run(["Hi <think>still reasoning"])).toBe("Hi ");
  });

  it("reports whether it is inside a think block", () => {
    const f = createThinkFilter();
    f.push("<think>hmm");
    expect(f.thinking).toBe(true);
    f.push("</think>ok");
    expect(f.thinking).toBe(false);
  });
});
