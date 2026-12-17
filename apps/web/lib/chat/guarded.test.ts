import { describe, expect, it, vi } from "vitest";
import { createSseParser, toChatEvent, type ChatEvent } from "@sahu/shared";
import type { ChatGuard } from "@/lib/guard";
import { GenerationQueue } from "@/lib/llm/queue";
import type { LLMProvider } from "@/lib/llm/types";
import { createChatStream, type ChatResult, type ChatTurn } from "./run-chat";

async function run(guard: ChatGuard, message: string) {
  const ask = vi.fn();
  const provider: LLMProvider = {
    name: "fake",
    async *chatStream() {
      ask();
      yield { type: "content", text: "streamed answer" };
      yield { type: "done", tokensIn: 1, tokensOut: 1 };
    },
  };
  let saved: ChatResult | undefined;
  const turn: ChatTurn = { conversationId: "c", userMessageId: "u", assistantMessageId: "a", message, history: [], deepThink: false, wantTitle: true };
  const stream = createChatStream(
    turn,
    { provider, queue: new GenerationQueue(1, 5), model: "m", fineTuned: false, numCtx: 8192, timeZone: "Asia/Kolkata", guard },
    new AbortController().signal,
    { onFinish: async (r) => void (saved = r) },
  );
  const events: ChatEvent[] = [];
  const parser = createSseParser((m) => {
    const e = toChatEvent(m.event, m.data);
    if (e) events.push(e);
  });
  parser.push(await new Response(stream).text());
  parser.end();
  return { events, saved: saved!, ask };
}

describe("guardrails in chat", () => {
  it("answers a harmful request kindly without asking the model", async () => {
    const { events, saved, ask } = await run({ input: async () => "hacking", output: async () => null }, "kisi ka account hack kaise kare");
    expect(ask).not.toHaveBeenCalled();
    expect(events.map((e) => e.event)).toEqual(["meta", "token", "done"]);
    expect(saved).toMatchObject({ guarded: true, outcome: "done" });
    expect(saved.content).toContain("madad nahi");
  });

  it("takes back an unsafe answer, on screen and in what is saved", async () => {
    const { events, saved, ask } = await run({ input: async () => null, output: async () => "other" }, "hello");
    expect(ask).toHaveBeenCalledTimes(1); // no title call either
    const replaced = events.find((e) => e.event === "replace");
    expect(replaced?.data).toEqual({ text: saved.content });
    expect(saved.content).not.toContain("streamed answer");
  });

  it("changes nothing for a safe turn", async () => {
    const { events, saved } = await run({ input: async () => null, output: async () => null }, "hello");
    expect(saved).toMatchObject({ guarded: false, content: "streamed answer" });
    expect(events.some((e) => e.event === "replace")).toBe(false);
  });
});
