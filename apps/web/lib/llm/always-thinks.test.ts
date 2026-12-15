import { describe, expect, it } from "vitest";
import { generateTitle } from "@/lib/chat/title";
import { decideSearch } from "@/lib/search/classify";
import { GenerationQueue } from "./queue";
import type { LLMChatParams, LLMProvider } from "./types";

/** A provider that records calls; `alwaysThinks` says whether the model reasons before every answer. */
function fakeProvider(alwaysThinks: boolean, reply: string) {
  const calls: LLMChatParams[] = [];
  const provider: LLMProvider = {
    name: "fake",
    alwaysThinks: async () => alwaysThinks,
    async *chatStream(params) {
      calls.push(params);
      yield { type: "content", text: reply };
      yield { type: "done", tokensIn: 1, tokensOut: 1 };
    },
  };
  return { provider, calls };
}

const base = { queue: new GenerationQueue(1, 10), model: "m", today: "2026-12-15" };

describe("helper calls on always-thinking models", () => {
  it("search Auto uses keyword rules instead of a model call", async () => {
    const { provider, calls } = fakeProvider(true, '{"needs_search": false}');
    const signal = new AbortController().signal;
    expect(await decideSearch("petrol price in Delhi today", [], { ...base, provider }, signal)).toMatchObject({ search: true, by: "rule" });
    expect(await decideSearch("explain recursion simply", [], { ...base, provider }, signal)).toMatchObject({ search: false, by: "rule" });
    expect(calls).toHaveLength(0);
  });

  it("other models still ask the classifier", async () => {
    const { provider, calls } = fakeProvider(false, '{"needs_search": true, "query": "ipl final winner"}');
    const d = await decideSearch("who won the ipl final", [], { ...base, provider }, new AbortController().signal);
    expect(d).toMatchObject({ search: true, query: "ipl final winner", by: "model" });
    expect(calls).toHaveLength(1);
  });

  it("titles: always-thinking models keep the instant fallback title", async () => {
    const thinker = fakeProvider(true, "Masala Chai Recipe");
    expect(await generateTitle({ ...base, provider: thinker.provider }, "how to make chai", "…", new AbortController().signal)).toBeNull();
    expect(thinker.calls).toHaveLength(0);
    const normal = fakeProvider(false, "Masala Chai Recipe");
    expect(await generateTitle({ ...base, provider: normal.provider }, "how to make chai", "…", new AbortController().signal)).toBe("Masala Chai Recipe");
  });
});
