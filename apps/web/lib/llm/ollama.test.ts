import { describe, expect, it } from "vitest";
import { BRIEF_REASONING, FORCED_THINKING_HEADROOM, createOllamaProvider, createThinkingProbe, readNdjson, withBriefReasoning } from "./ollama";
import { LLMError, type LLMStreamChunk } from "./types";

/** Builds a streaming Response whose body arrives in the given raw pieces. */
function streamResponse(pieces: string[], status = 200): Response {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const p of pieces) c.enqueue(enc.encode(p));
      c.close();
    },
  });
  return new Response(body, { status });
}

const line = (o: unknown) => JSON.stringify(o) + "\n";

async function collect(it: AsyncIterable<LLMStreamChunk>): Promise<LLMStreamChunk[]> {
  const out: LLMStreamChunk[] = [];
  for await (const c of it) out.push(c);
  return out;
}

const params = { model: "qwen3:4b", messages: [{ role: "user" as const, content: "hi" }], think: false };
/** Most tests use a hybrid model (think:false really turns thinking off). */
const hybrid = { alwaysThinks: async () => false };

describe("readNdjson", () => {
  it("keeps a Hindi character intact when its bytes are split across chunks", async () => {
    const bytes = new TextEncoder().encode(line({ t: "नमस्ते" }));
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        // Byte 9 falls inside the first 3-byte Devanagari character.
        c.enqueue(bytes.slice(0, 9));
        c.enqueue(bytes.slice(9));
        c.close();
      },
    });
    const out: unknown[] = [];
    for await (const o of readNdjson(body)) out.push(o);
    expect(out).toEqual([{ t: "नमस्ते" }]);
  });

  it("parses lines split across chunks", async () => {
    const wire = line({ a: 1 }) + line({ b: "नमस्ते" });
    const mid = Math.floor(wire.length / 2);
    const out: unknown[] = [];
    for await (const o of readNdjson(streamResponse([wire.slice(0, mid), wire.slice(mid)]).body!)) out.push(o);
    expect(out).toEqual([{ a: 1 }, { b: "नमस्ते" }]);
  });
});

describe("Ollama provider", () => {
  it("streams content and thinking, then token counts, and sends the right request", async () => {
    let sent: Record<string, unknown> = {};
    const provider = createOllamaProvider({
      baseUrl: "http://ollama:11434",
      numCtx: 8192,
      keepAlive: -1,
      ...hybrid,
      fetch: (async (url: string, init: RequestInit) => {
        expect(url).toBe("http://ollama:11434/api/chat");
        sent = JSON.parse(String(init.body));
        return streamResponse([
          line({ message: { content: "", thinking: "hmm" } }),
          line({ message: { content: "Nam" } }),
          line({ message: { content: "aste" } }),
          line({ message: { content: "" }, done: true, prompt_eval_count: 12, eval_count: 3 }),
        ]);
      }) as typeof fetch,
    });

    const chunks = await collect(provider.chatStream({ ...params, temperature: 0.7, maxTokens: 100 }));
    expect(chunks).toEqual([
      { type: "thinking", text: "hmm" },
      { type: "content", text: "Nam" },
      { type: "content", text: "aste" },
      { type: "done", tokensIn: 12, tokensOut: 3 },
    ]);
    expect(sent).toMatchObject({
      model: "qwen3:4b",
      stream: true,
      think: false,
      keep_alive: -1,
      options: { num_ctx: 8192, temperature: 0.7, num_predict: 100 },
    });
  });

  it("retries without `think` when the model doesn't support it", async () => {
    const bodies: Record<string, unknown>[] = [];
    const provider = createOllamaProvider({
      baseUrl: "http://o",
      numCtx: 4096,
      keepAlive: "30m",
      ...hybrid,
      fetch: (async (_u: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        if (bodies.length === 1) return new Response('{"error":"model does not support thinking"}', { status: 400 });
        return streamResponse([line({ message: { content: "ok" }, done: true })]);
      }) as typeof fetch,
    });
    const chunks = await collect(provider.chatStream({ ...params, think: true }));
    expect(bodies[0]).toHaveProperty("think", true);
    expect(bodies[1]).not.toHaveProperty("think");
    expect(chunks.at(-1)).toMatchObject({ type: "done" });
  });

  it("maps failures to typed errors", async () => {
    const make = (fetchImpl: typeof fetch) =>
      collect(createOllamaProvider({ baseUrl: "http://o", numCtx: 1, keepAlive: -1, ...hybrid, fetch: fetchImpl }).chatStream(params));

    const refused = (async () => {
      throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    }) as unknown as typeof fetch;
    await expect(make(refused)).rejects.toMatchObject({ code: "unreachable" });

    const notFound = (async () => new Response('{"error":"model not found"}', { status: 404 })) as unknown as typeof fetch;
    await expect(make(notFound)).rejects.toMatchObject({ code: "model_missing" });

    const midError = (async () => streamResponse([line({ error: "out of memory" })])) as unknown as typeof fetch;
    await expect(make(midError)).rejects.toBeInstanceOf(LLMError);

    const truncated = (async () => streamResponse([line({ message: { content: "half" } })])) as unknown as typeof fetch;
    await expect(make(truncated)).rejects.toMatchObject({ code: "bad_response" });
  });
});

describe("thinking-only models", () => {
  it("asks for think:true when the model always thinks, so reasoning never reaches the answer", async () => {
    let sent: Record<string, unknown> = {};
    const provider = createOllamaProvider({
      baseUrl: "http://o",
      numCtx: 4096,
      keepAlive: -1,
      alwaysThinks: async () => true,
      fetch: (async (_u: string, init: RequestInit) => {
        sent = JSON.parse(String(init.body));
        return streamResponse([
          line({ message: { content: "", thinking: "user wants hi" } }),
          line({ message: { content: "hi" }, done: true }),
        ]);
      }) as typeof fetch,
    });
    const chunks = await collect(provider.chatStream(params));
    expect(sent).toHaveProperty("think", true);
    expect(chunks.filter((c) => c.type === "content")).toEqual([{ type: "content", text: "hi" }]);
  });

  it("asks forced thinkers to keep reasoning short, but never when Deep Think was requested", async () => {
    const sent: { messages: { role: string; content: string }[] }[] = [];
    const make = (alwaysThinks: boolean) =>
      createOllamaProvider({
        baseUrl: "http://o",
        numCtx: 8192,
        keepAlive: -1,
        alwaysThinks: async () => alwaysThinks,
        fetch: (async (_u: string, init: RequestInit) => {
          sent.push(JSON.parse(String(init.body)));
          return streamResponse([line({ message: { content: "ok" }, done: true })]);
        }) as typeof fetch,
      });
    const withSystem = { ...params, messages: [{ role: "system" as const, content: "You are Sahu." }, ...params.messages] };
    await collect(make(true).chatStream(withSystem));
    await collect(make(true).chatStream({ ...withSystem, think: true }));
    await collect(make(false).chatStream(withSystem));
    expect(sent[0]!.messages[0]!.content).toBe(`You are Sahu.\n\n${BRIEF_REASONING}`);
    expect(sent[1]!.messages[0]!.content).toBe("You are Sahu.");
    expect(sent[2]!.messages[0]!.content).toBe("You are Sahu.");
    expect(withSystem.messages[0]!.content).toBe("You are Sahu."); // caller's array untouched
  });

  it("adds a system message for the reasoning budget when there is none", () => {
    expect(withBriefReasoning([{ role: "user", content: "hi" }])).toEqual([
      { role: "system", content: BRIEF_REASONING },
      { role: "user", content: "hi" },
    ]);
  });

  it("gives forced reasoning its own token room, so a small answer budget isn't used up by thinking", async () => {
    const sent: { think?: boolean; options?: { num_predict?: number } }[] = [];
    const make = (alwaysThinks: boolean) =>
      createOllamaProvider({
        baseUrl: "http://o",
        numCtx: 8192,
        keepAlive: -1,
        alwaysThinks: async () => alwaysThinks,
        fetch: (async (_u: string, init: RequestInit) => {
          sent.push(JSON.parse(String(init.body)));
          return streamResponse([line({ message: { content: "ok" }, done: true })]);
        }) as typeof fetch,
      });
    await collect(make(true).chatStream({ ...params, maxTokens: 2048 }));
    await collect(make(true).chatStream({ ...params, think: true, maxTokens: 4096 })); // asked for: budget already includes it
    await collect(make(false).chatStream({ ...params, maxTokens: 2048 }));
    await collect(make(true).chatStream(params)); // no limit stays no limit
    expect(sent.map((b) => [b.think, b.options?.num_predict])).toEqual([
      [true, 2048 + FORCED_THINKING_HEADROOM],
      [true, 4096],
      [false, 2048],
      [true, undefined],
    ]);
  });

  it("detects them from /api/show (thinking capability, template ignores $.Think) and caches", async () => {
    const calls: string[] = [];
    const shows: Record<string, unknown> = {
      "qwen3:4b": { capabilities: ["completion", "thinking"], template: "{{ if $.IsThinkSet }}<think>{{ .Thinking }}{{ end }}<think>" },
      "sahu-1": { capabilities: ["completion", "thinking"], template: "{{ if not (and $.IsThinkSet $.Think) }}<think>\n\n</think>{{ end }}" },
      "llama3.2": { capabilities: ["completion"], template: "{{ .Prompt }}" },
    };
    const f = (async (_u: string, init: RequestInit) => {
      const { model } = JSON.parse(String(init.body)) as { model: string };
      calls.push(model);
      return model in shows ? new Response(JSON.stringify(shows[model])) : new Response("{}", { status: 404 });
    }) as typeof fetch;
    const probe = createThinkingProbe("http://o", f);
    expect(await probe("qwen3:4b")).toBe(true);
    expect(await probe("qwen3:4b")).toBe(true);
    expect(await probe("sahu-1")).toBe(false);
    expect(await probe("llama3.2")).toBe(false);
    expect(await probe("missing")).toBe(false);
    expect(calls.filter((m) => m === "qwen3:4b")).toHaveLength(1);
  });

  it("falls back to false when Ollama can't be asked", async () => {
    const probe = createThinkingProbe("http://o", (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch);
    expect(await probe("qwen3:4b")).toBe(false);
  });
});
