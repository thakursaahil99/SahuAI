import { describe, expect, it, vi } from "vitest";
import { chatRequestSchema, createSseParser, toChatEvent, type ChatEvent } from "@sahu/shared";
import { GenerationQueue } from "@/lib/llm/queue";
import { LLMError, type LLMChatParams, type LLMProvider, type LLMStreamChunk } from "@/lib/llm/types";
import { createChatStream, type ChatResult, type ChatTurn, type RunChatDeps } from "./run-chat";

function fakeProvider(chunks: LLMStreamChunk[] | (() => AsyncIterable<LLMStreamChunk>), seen?: LLMChatParams[]) {
  return {
    name: "fake",
    async *chatStream(p: LLMChatParams) {
      seen?.push(p);
      if (typeof chunks === "function") yield* chunks();
      else yield* chunks;
    },
  } satisfies LLMProvider;
}

function deps(provider: LLMProvider, extra: Partial<RunChatDeps> = {}): RunChatDeps {
  return {
    provider,
    queue: new GenerationQueue(1, 5),
    model: "qwen3:4b",
    fineTuned: false,
    numCtx: 8192,
    timeZone: "Asia/Kolkata",
    now: () => new Date("2026-12-11T06:00:00Z"),
    ...extra,
  };
}

async function readEvents(stream: ReadableStream<Uint8Array>): Promise<ChatEvent[]> {
  const events: ChatEvent[] = [];
  const parser = createSseParser((m) => {
    const e = toChatEvent(m.event, m.data);
    if (e) events.push(e);
  });
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    parser.push(decoder.decode(value, { stream: true }));
  }
  parser.end();
  return events;
}

const request = (over: Partial<ChatTurn> = {}): ChatTurn => ({
  conversationId: "c-1",
  userMessageId: "u-1",
  assistantMessageId: "a-1",
  message: "Tum kaun ho?",
  history: [],
  deepThink: false,
  wantTitle: false,
  ...over,
});

describe("createChatStream", () => {
  it("emits meta → thinking → tokens → done, hiding <think> text", async () => {
    const seen: LLMChatParams[] = [];
    const provider = fakeProvider(
      [
        { type: "content", text: "<think>\n\n</think>\n\n" },
        { type: "content", text: "Main Sahu " },
        { type: "thinking", text: "secret" },
        { type: "content", text: "AI hoon." },
        { type: "done", tokensIn: 50, tokensOut: 5 },
      ],
      seen,
    );
    const events = await readEvents(createChatStream(request(), deps(provider), new AbortController().signal));

    expect(events.map((e) => e.event)).toEqual(["meta", "status", "token", "token", "done"]);
    expect(events[0]).toEqual({
      event: "meta",
      data: { conversationId: "c-1", userMessageId: "u-1", messageId: "a-1", model: "qwen3:4b" },
    });
    expect(events[1]).toEqual({ event: "status", data: { step: "thinking" } });
    const text = events.flatMap((e) => (e.event === "token" ? [e.data.t] : [])).join("");
    expect(text).toBe("Main Sahu AI hoon.");
    expect(events.at(-1)).toMatchObject({ event: "done", data: { tokensIn: 50, tokensOut: 5 } });

    // The model got Sahu's system prompt, the date, and the user's message last.
    const msgs = seen[0]!.messages;
    expect(msgs[0]!.role).toBe("system");
    expect(msgs[0]!.content).toContain("Sahu AI");
    expect(msgs[0]!.content).toContain("11 December 2026");
    expect(msgs[0]!.content).not.toContain("fine-tuning an open-source"); // honest before sahu-1
    expect(msgs.at(-1)).toEqual({ role: "user", content: "Tum kaun ho?" });
    expect(seen[0]!.think).toBe(false);
  });

  it("passes history and deep-think settings to the model", async () => {
    const seen: LLMChatParams[] = [];
    const provider = fakeProvider([{ type: "content", text: "ok" }, { type: "done", tokensIn: 1, tokensOut: 1 }], seen);
    const req = request({
      deepThink: true,
      history: [
        { role: "user", content: "pehla sawaal" },
        { role: "assistant", content: "pehla jawab" },
      ],
    });
    await readEvents(createChatStream(req, deps(provider), new AbortController().signal));
    expect(seen[0]!.think).toBe(true);
    expect(seen[0]!.temperature).toBe(0.6);
    expect(seen[0]!.messages.map((m) => m.content).slice(1)).toEqual(["pehla sawaal", "pehla jawab", "Tum kaun ho?"]);
  });

  it("turns provider failures into a friendly error event", async () => {
    const provider = fakeProvider(async function* () {
      throw new LLMError("unreachable", "ECONNREFUSED 127.0.0.1:11434");
    });
    const logged: unknown[] = [];
    const events = await readEvents(
      createChatStream(request(), deps(provider, { logError: (e) => logged.push(e) }), new AbortController().signal),
    );
    const last = events.at(-1);
    expect(last?.event).toBe("error");
    expect(last?.event === "error" && last.data.message).toMatch(/napping/);
    expect(JSON.stringify(events)).not.toContain("127.0.0.1"); // internals stay in the log
    expect(logged).toHaveLength(1);
  });

  it("recognises an LLMError from another module copy (dev hot-reload)", async () => {
    class StaleLLMError extends Error {
      readonly code = "model_missing";
      override name = "LLMError";
    }
    const provider = fakeProvider(async function* () {
      throw new StaleLLMError("not found");
    });
    const events = await readEvents(createChatStream(request(), deps(provider), new AbortController().signal));
    const last = events.at(-1);
    expect(last?.event === "error" && last.data.message).toMatch(/isn't installed/);
  });

  it("reports an empty answer as an error instead of a silent done", async () => {
    const provider = fakeProvider([{ type: "content", text: "<think>only thoughts</think>" }, { type: "done", tokensIn: 1, tokensOut: 1 }]);
    const events = await readEvents(createChatStream(request(), deps(provider), new AbortController().signal));
    expect(events.at(-1)?.event).toBe("error");
  });

  it("sends queue positions while waiting and releases the slot afterwards", async () => {
    const queue = new GenerationQueue(1, 5);
    const hold = await queue.acquire(); // someone else is generating
    const provider = fakeProvider([{ type: "content", text: "hi" }, { type: "done", tokensIn: 1, tokensOut: 1 }]);
    const pending = readEvents(createChatStream(request(), deps(provider, { queue }), new AbortController().signal));

    await new Promise((r) => setTimeout(r, 5));
    hold();
    const events = await pending;
    expect(events[1]).toEqual({ event: "status", data: { step: "queued", position: 1 } });
    expect(events.at(-1)?.event).toBe("done");
    expect(queue.stats).toEqual({ active: 0, waiting: 0 });
  });

  it("stops quietly and frees the slot when the client aborts", async () => {
    const queue = new GenerationQueue(1, 5);
    const ac = new AbortController();
    const provider = fakeProvider(async function* () {
      yield { type: "content", text: "partial " } as LLMStreamChunk;
      ac.abort();
      throw new LLMError("aborted", "aborted");
    });
    const events = await readEvents(createChatStream(request(), deps(provider, { queue }), ac.signal));
    expect(events.some((e) => e.event === "error")).toBe(false);
    expect(queue.stats).toEqual({ active: 0, waiting: 0 });
  });
});

describe("createChatStream persistence hooks", () => {
  it("saves the finished answer before `done`, then sends the auto title", async () => {
    const order: string[] = [];
    const results: ChatResult[] = [];
    let call = 0;
    const provider = {
      name: "fake",
      async *chatStream() {
        call++;
        if (call === 1) {
          yield { type: "content", text: "Namaste! Main Sahu AI hoon." } as LLMStreamChunk;
          yield { type: "done", tokensIn: 40, tokensOut: 8 } as LLMStreamChunk;
        } else {
          yield { type: "content", text: '"Sahu AI se parichay."' } as LLMStreamChunk;
        }
      },
    } satisfies LLMProvider;

    const events = await readEvents(
      createChatStream(request({ wantTitle: true }), deps(provider), new AbortController().signal, {
        onFinish: async (r) => {
          order.push("finish");
          results.push(r);
        },
        onTitle: async (t) => {
          order.push(`title:${t}`);
        },
        onClose: () => order.push("close"),
      }),
    );

    expect(events.map((e) => e.event)).toEqual(["meta", "status", "token", "done", "title"]);
    expect(events.at(-1)).toEqual({ event: "title", data: { conversationId: "c-1", title: "Sahu AI se parichay" } });
    expect(results[0]).toMatchObject({ content: "Namaste! Main Sahu AI hoon.", tokensIn: 40, tokensOut: 8, outcome: "done" });
    expect(order).toEqual(["finish", "title:Sahu AI se parichay", "close"]);
  });

  it("keeps the partial answer when the user presses Stop", async () => {
    const ac = new AbortController();
    const results: ChatResult[] = [];
    const provider = fakeProvider(async function* () {
      yield { type: "content", text: "Aadha jawab " } as LLMStreamChunk;
      ac.abort();
      throw new LLMError("aborted", "aborted");
    });
    let closed = false;
    await readEvents(
      createChatStream(request({ wantTitle: true }), deps(provider), ac.signal, {
        onFinish: async (r) => void results.push(r),
        onClose: () => (closed = true),
      }),
    );
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ content: "Aadha jawab ", outcome: "stopped" });
    expect(closed).toBe(true);
  });

  it("still finishes cleanly when saving fails (error is only logged)", async () => {
    const logged: unknown[] = [];
    const provider = fakeProvider([{ type: "content", text: "ok" }, { type: "done", tokensIn: 1, tokensOut: 1 }]);
    const events = await readEvents(
      createChatStream(request(), deps(provider, { logError: (e) => logged.push(e) }), new AbortController().signal, {
        onFinish: async () => {
          throw new Error("db down");
        },
      }),
    );
    expect(events.at(-1)?.event).toBe("done");
    expect(logged).toHaveLength(1);
  });
});

describe("chatRequestSchema", () => {
  it("applies defaults and enforces the 4000-char limit", () => {
    expect(chatRequestSchema.parse({ message: "hi" })).toMatchObject({
      conversationId: null,
      search: "auto",
      deepThink: false,
      action: "send",
    });
    expect(chatRequestSchema.safeParse({ message: "x".repeat(4001) }).success).toBe(false);
    expect(chatRequestSchema.safeParse({ message: "   " }).success).toBe(false);
    expect(chatRequestSchema.safeParse({ message: "hi", action: "delete-all" }).success).toBe(false);
    expect(chatRequestSchema.safeParse({ message: "hi", conversationId: "not-a-uuid" }).success).toBe(false);
  });
});

describe("createChatStream + web search (Phase 3)", () => {
  const okSearch = {
    status: "ok" as const,
    query: "top news",
    sources: [{ n: 1, title: "Khabar", url: "https://news.example/a", domain: "news.example" }],
    passages: [{ n: 1, text: "Chandrayaan mission safal raha." }],
  };

  it("search on: searching → reading → sources → answer, with sources in the prompt and saved", async () => {
    const seen: LLMChatParams[] = [];
    const saved: ChatResult[] = [];
    const provider = fakeProvider([{ type: "content", text: "Mission safal raha [1]." }, { type: "done", tokensIn: 9, tokensOut: 5 }], seen);
    const research = async (_t: ChatTurn, _s: AbortSignal, onStatus: (s: { step: "searching" } | { step: "reading"; count: number }) => void) => {
      onStatus({ step: "searching" });
      onStatus({ step: "reading", count: 4 });
      return okSearch;
    };
    const events = await readEvents(
      createChatStream(request({ search: "on" }), deps(provider, { research }), new AbortController().signal, {
        onFinish: async (r) => void saved.push(r),
      }),
    );
    expect(events.map((e) => e.event)).toEqual(["meta", "status", "status", "sources", "status", "token", "done"]);
    expect(events[2]).toEqual({ event: "status", data: { step: "reading", count: 4 } });
    expect(events[3]).toEqual({ event: "sources", data: okSearch.sources });
    const system = seen[0]!.messages[0]!.content;
    expect(system).toContain('<source n="1" title="Khabar" url="https://news.example/a">');
    expect(system).toContain("Chandrayaan mission safal raha.");
    expect(saved[0]!.sources).toEqual(okSearch.sources);
  });

  it("search off: never calls research and sends no sources", async () => {
    const seen: LLMChatParams[] = [];
    const research = vi.fn(async () => okSearch);
    const provider = fakeProvider([{ type: "content", text: "ok" }, { type: "done", tokensIn: 1, tokensOut: 1 }], seen);
    const events = await readEvents(
      createChatStream(request({ search: "off" }), deps(provider, { research }), new AbortController().signal),
    );
    expect(research).not.toHaveBeenCalled();
    expect(events.some((e) => e.event === "sources")).toBe(false);
    expect(seen[0]!.messages[0]!.content).toContain("No web search was done");
  });

  it("search failed: still answers, and tells the model to say so", async () => {
    const seen: LLMChatParams[] = [];
    const provider = fakeProvider([{ type: "content", text: "ok" }, { type: "done", tokensIn: 1, tokensOut: 1 }], seen);
    const research = async () => ({ status: "failed" as const, query: "q", reason: "search_unavailable" });
    const events = await readEvents(
      createChatStream(request({ search: "auto" }), deps(provider, { research }), new AbortController().signal),
    );
    expect(events.at(-1)?.event).toBe("done");
    expect(events.some((e) => e.event === "sources")).toBe(false);
    expect(seen[0]!.messages[0]!.content).toMatch(/web search was attempted for this message but failed/i);
  });

  it("auto mode that decides 'no search' behaves like off", async () => {
    const seen: LLMChatParams[] = [];
    const provider = fakeProvider([{ type: "content", text: "ok" }, { type: "done", tokensIn: 1, tokensOut: 1 }], seen);
    const events = await readEvents(
      createChatStream(request({ search: "auto" }), deps(provider, { research: async () => null }), new AbortController().signal),
    );
    expect(events.map((e) => e.event)).toEqual(["meta", "status", "token", "done"]);
  });
});

describe("createChatStream + documents (Phase 4)", () => {
  const passage = (id: string, content: string, page: number | null) => ({
    id,
    documentId: "doc-" + id,
    filename: "handbook.pdf",
    content,
    page,
    heading: null,
    idx: 0,
    score: 1,
  });

  it("retrieves passages, sends `documents`, puts them in the prompt and saves them", async () => {
    const seen: LLMChatParams[] = [];
    const saved: ChatResult[] = [];
    const retrieveDocs = vi.fn(async () => [passage("1", "Refunds within 7 days.", 3)]);
    const provider = fakeProvider([{ type: "content", text: "7 din [Doc: handbook.pdf, p.3]." }, { type: "done", tokensIn: 5, tokensOut: 5 }], seen);
    const events = await readEvents(
      createChatStream(request({ documentIds: ["doc-1"], message: "page 3?" }), deps(provider, { retrieveDocs }), new AbortController().signal, {
        onFinish: async (r) => void saved.push(r),
      }),
    );
    expect(events.map((e) => e.event)).toEqual(["meta", "status", "documents", "status", "token", "done"]);
    expect(events[1]).toEqual({ event: "status", data: { step: "documents", count: 1 } });
    expect(events[2]).toEqual({ event: "documents", data: [{ n: 1, documentId: "doc-1", filename: "handbook.pdf", page: 3 }] });
    const system = seen[0]!.messages[0]!.content;
    expect(system).toContain('<source kind="document" n="D1" file="handbook.pdf" page="3" cite="[Doc: handbook.pdf, p.3]">');
    expect(system).toContain("Refunds within 7 days.");
    expect(saved[0]!.docSources).toHaveLength(1);
  });

  it("skips retrieval without documents, and still answers if retrieval fails", async () => {
    const retrieveDocs = vi.fn(async () => [passage("1", "x", 1)]);
    const provider = fakeProvider([{ type: "content", text: "ok" }, { type: "done", tokensIn: 1, tokensOut: 1 }]);
    await readEvents(createChatStream(request(), deps(provider, { retrieveDocs }), new AbortController().signal));
    expect(retrieveDocs).not.toHaveBeenCalled();

    const logError = vi.fn();
    const failing = async () => {
      throw new Error("db down");
    };
    const events = await readEvents(
      createChatStream(
        request({ documentIds: ["d"] }),
        deps(fakeProvider([{ type: "content", text: "ok" }, { type: "done", tokensIn: 1, tokensOut: 1 }]), { retrieveDocs: failing, logError }),
        new AbortController().signal,
      ),
    );
    expect(events.at(-1)!.event).toBe("done");
    expect(events.some((e) => e.event === "documents")).toBe(false);
    expect(logError).toHaveBeenCalled();
  });

  it("keeps documents + web sources + answer inside num_ctx", async () => {
    const seen: LLMChatParams[] = [];
    const big = (i: number) => passage(String(i), `Document passage ${i}. ` + "lorem ipsum dolor ".repeat(400), i);
    const web = {
      status: "ok" as const,
      query: "q",
      sources: [1, 2, 3, 4, 5, 6].map((n) => ({ n, title: `S${n}`, url: `https://s${n}.example/`, domain: `s${n}.example` })),
      passages: [1, 2, 3, 4, 5, 6].map((n) => ({ n, text: `Web passage ${n}. ` + "sit amet ".repeat(500) })),
    };
    const provider = fakeProvider([{ type: "content", text: "ok" }, { type: "done", tokensIn: 1, tokensOut: 1 }], seen);
    await readEvents(
      createChatStream(
        request({ documentIds: ["d"], search: "on" }),
        deps(provider, { retrieveDocs: async () => [1, 2, 3, 4, 5, 6].map(big), research: async () => web, ragContextTokens: 3000 }),
        new AbortController().signal,
      ),
    );
    const { estimateTokens } = await import("@/lib/llm/context");
    const promptTokens = seen[0]!.messages.reduce((n, m) => n + estimateTokens(m.content) + 6, 0);
    expect(promptTokens + 2048).toBeLessThanOrEqual(8192);
    const system = seen[0]!.messages[0]!.content;
    expect(system).toContain("Document passage 1.");
    expect(system).toContain("Web passage 1.");
    expect(system).not.toContain("Web passage 6."); // lowest-ranked web passages dropped to fit
  });
});

describe("createChatStream: empty answers", () => {
  it("explains when the whole output budget went into hidden reasoning", async () => {
    const run = async (tokensOut: number) => {
      const provider = fakeProvider([
        { type: "thinking", text: "hmm ".repeat(50) },
        { type: "done", tokensIn: 100, tokensOut },
      ]);
      const events = await readEvents(createChatStream(request(), deps(provider), new AbortController().signal));
      const err = events.find((e) => e.event === "error");
      return err && err.event === "error" ? err.data.message : null;
    };
    expect(await run(2048)).toContain("spent all its room thinking");
    expect(await run(5)).toContain("empty answer");
  });
});
