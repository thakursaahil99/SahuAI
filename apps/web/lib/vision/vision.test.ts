import { describe, expect, it } from "vitest";
import { createSseParser, toChatEvent, chatRequestSchema } from "@sahu/shared";
import { createChatStream } from "@/lib/chat/run-chat";
import { computeFeatures } from "@/lib/llm/capabilities";
import { toOllamaMessages } from "@/lib/llm/ollama";
import { GenerationQueue } from "@/lib/llm/queue";
import { buildSystemPrompt } from "@/lib/llm/system-prompt";
import type { LLMChatParams, LLMProvider } from "@/lib/llm/types";
import { generateImage, imageServiceHealthy } from "@/lib/imagegen";
import { MAX_IMAGE_BYTES, parseImageDataUrl, pickVisionModel } from "./images";

// 1×1 images of each type (real headers).
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==";
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]).toString("base64");
const WEBP = Buffer.from("RIFF\x24\x00\x00\x00WEBPVP8 ", "latin1").toString("base64");

describe("parseImageDataUrl", () => {
  it("accepts real JPEG / PNG / WebP data URLs", () => {
    expect(parseImageDataUrl(`data:image/png;base64,${PNG}`)).toMatchObject({ mime: "image/png", base64: PNG });
    expect(parseImageDataUrl(`data:image/jpeg;base64,${JPEG}`)?.mime).toBe("image/jpeg");
    expect(parseImageDataUrl(`data:image/webp;base64,${WEBP}`)?.mime).toBe("image/webp");
  });
  it("rejects other types, fake headers, junk and oversized images", () => {
    expect(parseImageDataUrl(`data:image/svg+xml;base64,${PNG}`)).toBeNull(); // SVG can carry script
    expect(parseImageDataUrl(`data:image/jpeg;base64,${PNG}`)).toBeNull(); // says JPEG, is PNG
    expect(parseImageDataUrl("data:image/png;base64,not base64!")).toBeNull();
    expect(parseImageDataUrl("https://example.com/a.png")).toBeNull();
    const big = Buffer.alloc(MAX_IMAGE_BYTES + 10);
    big.set([0x89, 0x50, 0x4e, 0x47]);
    expect(parseImageDataUrl(`data:image/png;base64,${big.toString("base64")}`)).toBeNull();
  });
  it("the request schema caps count", () => {
    const base = { message: "hi" };
    expect(chatRequestSchema.safeParse({ ...base, images: ["a", "b", "c", "d"] }).success).toBe(false);
    expect(chatRequestSchema.parse(base).images).toEqual([]);
  });
});

describe("pickVisionModel", () => {
  it("prefers the configured model when it can see, else the first vision model installed", () => {
    expect(pickVisionModel(["qwen3:4b", "qwen3-vl:2b", "qwen3-vl:4b"], "qwen3-vl:4b")).toBe("qwen3-vl:4b");
    expect(pickVisionModel(["qwen3:4b", "qwen3-vl:2b"], "qwen3:4b")).toBe("qwen3-vl:2b");
    expect(pickVisionModel(["qwen3:4b"], undefined)).toBeNull();
    expect(pickVisionModel(null)).toBeNull();
  });
});

describe("photos reach the model", () => {
  it("Ollama messages carry `images` only when present", () => {
    const out = toOllamaMessages([
      { role: "user", content: "a" },
      { role: "user", content: "b", images: [PNG] },
    ]);
    expect(out[0]).not.toHaveProperty("images");
    expect(out[1]).toMatchObject({ images: [PNG] });
  });

  it("a photo turn puts the images on the last user message and adds the vision rules", async () => {
    const seen: LLMChatParams[] = [];
    const provider: LLMProvider = {
      name: "fake",
      async *chatStream(p) {
        seen.push(p);
        yield { type: "content", text: "Total ₹450" };
        yield { type: "done", tokensIn: 1, tokensOut: 1 };
      },
    };
    const stream = createChatStream(
      {
        conversationId: "c",
        userMessageId: "u",
        assistantMessageId: "a",
        message: "Is bill ka total kitna hai?",
        history: [
          { role: "user", content: "pehle" },
          { role: "assistant", content: "jawab" },
        ],
        deepThink: false,
        wantTitle: false,
        images: [PNG],
      },
      { provider, queue: new GenerationQueue(1, 5), model: "qwen3-vl:2b", fineTuned: false, numCtx: 4096, timeZone: "Asia/Kolkata" },
      new AbortController().signal,
    );
    const parser = createSseParser((m) => void toChatEvent(m.event, m.data));
    const reader = stream.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      parser.push(new TextDecoder().decode(value));
    }
    const msgs = seen[0]!.messages;
    expect(seen[0]!.model).toBe("qwen3-vl:2b");
    expect(msgs.at(-1)).toMatchObject({ role: "user", images: [PNG] });
    expect(msgs.slice(0, -1).every((m) => !m.images)).toBe(true);
    expect(msgs[0]!.content).toMatch(/add them up yourself/);
  });

  it("the vision rules are only in the prompt for photo turns", () => {
    const base = { now: new Date(), timeZone: "Asia/Kolkata", fineTuned: false };
    expect(buildSystemPrompt(base)).not.toMatch(/attached photo/);
    expect(buildSystemPrompt({ ...base, vision: true })).toMatch(/attached photo/);
  });
});

describe("image generation (GPU only)", () => {
  const cfg = { mainModel: "qwen3:4b" };
  it("stays hidden without a working image service, whatever the GPU", () => {
    expect(computeFeatures(cfg, { gpu: null, installedModels: [] }).imageGeneration.available).toBe(false);
    expect(computeFeatures(cfg, { gpu: { name: "RTX", vramGb: 24 }, installedModels: [] }).imageGeneration.available).toBe(false);
    expect(
      computeFeatures({ ...cfg, imageGenUrl: "http://gpu:7860" }, { gpu: null, installedModels: [], imageService: { ok: false } }).imageGeneration,
    ).toMatchObject({ available: false, detail: expect.stringMatching(/isn't answering/) });
  });
  it("turns on when the service answers", () => {
    const f = computeFeatures(
      { ...cfg, imageGenUrl: "http://gpu:7860" },
      { gpu: null, installedModels: [], imageService: { ok: true, model: "FLUX.1-schnell" } },
    );
    expect(f.imageGeneration).toEqual({ available: true, detail: "Uses FLUX.1-schnell" });
  });

  it("client: health, token header, PNG check", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fake = (async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith("/health")) return Response.json({ ok: true, model: "m" });
      return Response.json({ png: PNG, model: "m", seconds: 3 });
    }) as typeof fetch;
    expect(await imageServiceHealthy("http://gpu:7860/", fake)).toEqual({ ok: true, model: "m" });
    const out = await generateImage({ url: "http://gpu:7860", token: "s3cret" }, { prompt: "chai", width: 512, height: 512 }, new AbortController().signal, fake);
    expect(out.png).toBe(PNG);
    expect((calls[1]!.init!.headers as Record<string, string>).authorization).toBe("Bearer s3cret");

    const notPng = (async () => Response.json({ png: JPEG })) as unknown as typeof fetch;
    await expect(generateImage({ url: "http://x" }, { prompt: "chai", width: 512, height: 512 }, new AbortController().signal, notPng)).rejects.toThrow(/isn't a PNG/);
    const down = (async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;
    expect(await imageServiceHealthy("http://x", down)).toEqual({ ok: false });
  });
});
