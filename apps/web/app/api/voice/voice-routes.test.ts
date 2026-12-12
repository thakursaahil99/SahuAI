import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encodeWav } from "@/lib/voice/wav";

// Auth and server config are stubbed; the routes' own validation and the voice clients are real.
const state = vi.hoisted(() => ({
  stt: { url: "http://whisper" } as { url: string } | null,
  tts: { url: "http://piper", voices: { en: "en_US-ljspeech-medium" } } as { url: string; voices: Record<string, string> } | null,
}));

vi.mock("@/lib/http/api", async (orig) => ({
  ...(await orig<typeof import("@/lib/http/api")>()),
  rejectCrossSite: () => null,
  requireUser: async () => ({ ok: true, user: { id: "u-1" } }),
}));
vi.mock("@/lib/voice", async () => {
  const { SlidingWindowLimiter } = await import("@/lib/ratelimit");
  const stt = new SlidingWindowLimiter(1000, 60_000);
  const tts = new SlidingWindowLimiter(1000, 60_000);
  return { getSttConfig: () => state.stt, getTtsConfig: () => state.tts, getSttLimiter: () => stt, getTtsLimiter: () => tts };
});

const { POST: stt } = await import("./stt/route");
const { POST: tts } = await import("./tts/route");

const wav = (seconds: number, rate = 16000) => encodeWav(new Uint8Array(Math.round(rate * seconds) * 2), rate);
const sttReq = (body: Uint8Array, q = "") =>
  new NextRequest(`http://localhost/api/voice/stt${q}`, { method: "POST", body: body as BodyInit, headers: { "content-type": "audio/wav" } });
const ttsReq = (text: string) =>
  new NextRequest("http://localhost/api/voice/tts", { method: "POST", body: JSON.stringify({ text }), headers: { "content-type": "application/json" } });

let upstream: { url: string; body: unknown }[] = [];
beforeEach(() => {
  upstream = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    upstream.push({ url, body: init.body });
    if (url.endsWith("/inference")) return Response.json({ text: " Hello Sahu ", language: "english" });
    if (url.endsWith("/synthesize")) return new Response(new Uint8Array(2205 * 2), { headers: { "x-sample-rate": "22050" } });
    throw new TypeError("fetch failed");
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  state.stt = { url: "http://whisper" };
  state.tts = { url: "http://piper", voices: { en: "en_US-ljspeech-medium" } };
});

describe("POST /api/voice/stt", () => {
  it("transcribes a 16 kHz mono WAV via whisper.cpp", async () => {
    const res = await stt(sttReq(wav(1), "?lang=bogus"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: "Hello Sahu", language: "en" });
    expect(upstream).toHaveLength(1);
    expect((upstream[0]!.body as FormData).get("language")).toBe("auto"); // unknown ?lang falls back to auto
  });

  it("rejects non-WAV, wrong format, too short and too long audio without calling whisper", async () => {
    expect((await stt(sttReq(new TextEncoder().encode("x".repeat(100))))).status).toBe(415);
    expect((await stt(sttReq(wav(1, 44100)))).status).toBe(415);
    expect((await stt(sttReq(wav(0.1)))).status).toBe(400);
    expect((await stt(sttReq(wav(125)))).status).toBe(413);
    expect(upstream).toHaveLength(0);
  });

  it("says when voice typing isn't set up, or whisper is down", async () => {
    state.stt = null;
    expect((await stt(sttReq(wav(1)))).status).toBe(404);
    state.stt = { url: "http://down" };
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("fetch failed");
    });
    const res = await stt(sttReq(wav(1)));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/speech-to-text/);
  });
});

describe("POST /api/voice/tts", () => {
  it("returns a WAV for an English answer", async () => {
    const res = await tts(ttsReq("**Hello!** See [1]."));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("audio/wav");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(new TextDecoder().decode(bytes.subarray(0, 4))).toBe("RIFF");
  });

  it("reports a missing Hindi voice with a code the UI understands", async () => {
    const res = await tts(ttsReq("नमस्ते, आप कैसे हैं?"));
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "no_hindi_voice" });
    expect(upstream).toHaveLength(0);
  });

  it("validates input and says when read-aloud isn't set up", async () => {
    expect((await tts(ttsReq("   "))).status).toBe(400);
    state.tts = null;
    expect((await tts(ttsReq("Hello"))).status).toBe(404);
  });
});
