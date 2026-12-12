import { describe, expect, it } from "vitest";
import { VoiceError, languageCode, transcribe } from "./stt";
import { cleanTranscript, mainLanguage, splitByScript, textForSpeech } from "./text";
import { speak } from "./tts";
import { encodeWav, floatToPcm16, parseWav, resamplePcm16, silencePcm16 } from "./wav";

describe("wav helpers", () => {
  it("encodes and parses 16-bit mono PCM", () => {
    const pcm = floatToPcm16(new Float32Array([0, 0.5, -0.5, 1, -1]));
    const wav = encodeWav(pcm, 16000);
    expect(parseWav(wav)).toMatchObject({ sampleRate: 16000, channels: 1, bitsPerSample: 16, dataOffset: 44, dataLength: 10 });
    const v = new DataView(wav.buffer, 44);
    expect([v.getInt16(0, true), v.getInt16(6, true), v.getInt16(8, true)]).toEqual([0, 32767, -32768]);
  });

  it("rejects anything that isn't PCM WAV", () => {
    expect(parseWav(new TextEncoder().encode("%PDF-1.7 not audio at all, just some bytes to fill 44+ chars"))).toBeNull();
    const wav = encodeWav(new Uint8Array(8), 16000);
    wav[20] = 3; // format 3 = float, not PCM
    expect(parseWav(wav)).toBeNull();
  });

  it("resamples and makes silence of the right length", () => {
    const one = new Uint8Array(22050 * 2);
    expect(resamplePcm16(one, 22050, 16000).length).toBe(16000 * 2);
    expect(resamplePcm16(one, 16000, 16000)).toBe(one);
    expect(silencePcm16(500, 16000).length).toBe(16000);
  });
});

describe("text for speech", () => {
  it("drops code, links, citations, tables and emoji", () => {
    const md = [
      "## Refund policy 💸",
      "Customers get a **full refund** within 7 days [1][2], see [the docs](https://x.y/a_(b)) or https://evil.example.",
      "```js\nconsole.log('secret')\n```",
      "| Day | Rule |\n|---|---|\n| 1 | Full |",
      "- Bill needed [Doc: handbook.pdf, p.3]",
    ].join("\n");
    const t = textForSpeech(md);
    expect(t).toContain("Refund policy.");
    expect(t).toContain("Customers get a full refund within 7 days, see the docs or.");
    expect(t).toContain("Bill needed.");
    expect(t).not.toMatch(/console|https?|\[|\]|\||💸|\*\*|handbook/);
  });

  it("cuts very long answers at a sentence end", () => {
    const t = textForSpeech("This is one sentence. ".repeat(400), 1000);
    expect(t.length).toBeLessThanOrEqual(1000);
    expect(t.endsWith(".")).toBe(true);
  });

  it("splits Hindi and English runs, keeping single words with their sentence", () => {
    expect(splitByScript("नमस्ते! Your order ships today. धन्यवाद।")).toEqual([
      { lang: "hi", text: "नमस्ते!" },
      { lang: "en", text: "Your order ships today." },
      { lang: "hi", text: "धन्यवाद।" },
    ]);
    // "order" / "deliver" inside a Hindi sentence don't switch voices.
    expect(splitByScript("आपका order कल deliver होगा।")).toEqual([{ lang: "hi", text: "आपका order कल deliver होगा।" }]);
    expect(splitByScript("Hinglish: aapka order kal aayega.")).toEqual([{ lang: "en", text: "Hinglish: aapka order kal aayega." }]);
    expect(splitByScript("123 ... !!")).toEqual([]);
    expect(mainLanguage("मैं ठीक हूँ, thanks")).toBe("hi");
  });

  it("cleans whisper transcripts", () => {
    expect(cleanTranscript(" [BLANK_AUDIO] hello   there (music) ")).toBe("hello there");
  });
});

function fakeFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return handler(url, init);
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe("transcribe (whisper.cpp)", () => {
  const wav = encodeWav(new Uint8Array(16000), 16000);

  it("maps whisper's language names to codes", () => {
    expect(languageCode({ language: "english", language_probabilities: { en: 0.9, ja: 0.01 } })).toBe("en");
    expect(languageCode({ detected_language: "hindi" })).toBe("hi");
    expect(languageCode({})).toBeNull();
  });

  it("asks again in Hindi when Hindi speech is heard as Urdu", async () => {
    const { f, calls } = fakeFetch((_u, init) => {
      const lang = (init.body as FormData).get("language");
      return Response.json(
        lang === "hi"
          ? { text: " मुझे रिफंड चाहिए [BLANK_AUDIO]", language: "hindi" }
          : { text: "مجھے ریفنڈ چاہیے", detected_language: "urdu", language_probabilities: { ur: 0.6, hi: 0.3 } },
      );
    });
    const r = await transcribe({ url: "http://w", fetch: f }, wav, "auto");
    expect(r).toEqual({ text: "मुझे रिफंड चाहिए", language: "hi" });
    expect(calls.map((c) => (c.init.body as FormData).get("language"))).toEqual(["auto", "hi"]);
    expect(calls[0]!.url).toBe("http://w/inference");
    expect((calls[0]!.init.body as FormData).get("response_format")).toBe("verbose_json");
  });

  it("keeps an explicit language and reports an unreachable server as VoiceError", async () => {
    const ok = fakeFetch(() => Response.json({ text: "hello", language: "english" }));
    expect(await transcribe({ url: "http://w", fetch: ok.f }, wav, "en")).toEqual({ text: "hello", language: "en" });
    const down = fakeFetch(() => {
      throw new TypeError("fetch failed");
    });
    await expect(transcribe({ url: "http://w", fetch: down.f }, wav)).rejects.toBeInstanceOf(VoiceError);
  });
});

describe("speak (Piper)", () => {
  /** Fake Piper: returns `n` samples of a constant per request, at the voice's rate. */
  const piper = (rates: Record<string, number>) =>
    fakeFetch(async (_u, init) => {
      const { voice, text } = JSON.parse(String(init.body)) as { voice: string; text: string };
      const rate = rates[voice]!;
      const pcm = new Uint8Array(Math.round(rate / 10) * 2).fill(text.length % 200); // 0.1 s
      return new Response(pcm, { headers: { "x-sample-rate": String(rate) } });
    });

  it("reads Hindi and English with their own voices into one WAV", async () => {
    const { f, calls } = piper({ hi: 22050, en: 16000 });
    const wav = await speak({ url: "http://p", voices: { hi: "hi", en: "en" }, fetch: f }, "**नमस्ते!** Your order ships today [1].");
    expect(calls.map((c) => JSON.parse(String(c.init.body)))).toEqual([
      { voice: "hi", text: "नमस्ते!" },
      { voice: "en", text: "Your order ships today." },
    ]);
    const info = parseWav(wav)!;
    expect(info.sampleRate).toBe(22050);
    // 0.1 s + 0.12 s gap + 0.1 s (resampled from 16 kHz) ≈ 0.32 s
    expect(info.durationSec).toBeGreaterThan(0.3);
    expect(info.durationSec).toBeLessThan(0.34);
  });

  it("says so when Hindi text has no Hindi voice", async () => {
    const { f, calls } = piper({ en: 22050 });
    await expect(speak({ url: "http://p", voices: { en: "en" }, fetch: f }, "मैं ठीक हूँ, thank you very much.")).rejects.toMatchObject({
      code: "no_hindi_voice",
    });
    expect(calls).toHaveLength(0);
    // English-only (and Roman Hinglish) answers still work without a Hindi voice.
    const wav = await speak({ url: "http://p", voices: { en: "en" }, fetch: f }, "Main theek hoon, thank you!");
    expect(parseWav(wav)?.sampleRate).toBe(22050);
  });

  it("refuses an answer with nothing speakable", async () => {
    const { f } = piper({ en: 22050 });
    await expect(speak({ url: "http://p", voices: { en: "en" }, fetch: f }, "```\ncode only\n```")).rejects.toMatchObject({
      code: "no_voice",
    });
  });
});
