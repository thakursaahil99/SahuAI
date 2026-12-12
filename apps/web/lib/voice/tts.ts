import { NO_HINDI_VOICE } from "@sahu/shared";
import { VoiceError } from "./stt";
import { splitByScript, textForSpeech, type SpeechLang } from "./text";
import { encodeWav, resamplePcm16, silencePcm16 } from "./wav";

/**
 * Text-to-speech via our own Piper server (infra/piper/server.mjs). The answer is cleaned
 * for speech, split into Hindi/English runs, each run is synthesised with its voice, and
 * the pieces are joined into one WAV.
 */

export interface TtsConfig {
  url: string;
  /** Piper voice names (file names without .onnx). A missing Hindi voice is allowed. */
  voices: Partial<Record<SpeechLang, string>>;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

async function synthesizePiece(
  cfg: TtsConfig,
  voice: string,
  text: string,
  signal?: AbortSignal,
): Promise<{ pcm: Uint8Array; sampleRate: number }> {
  const f = cfg.fetch ?? fetch;
  const timeout = AbortSignal.timeout(cfg.timeoutMs ?? 60_000);
  let res: Response;
  try {
    res = await f(`${cfg.url}/synthesize`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ voice, text }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new VoiceError("unreachable", `Piper not reachable at ${cfg.url}: ${err instanceof Error ? err.message : err}`);
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new VoiceError("bad_response", `Piper → HTTP ${res.status} ${detail.slice(0, 200)}`);
  }
  const sampleRate = Number(res.headers.get("x-sample-rate"));
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 48_000) {
    throw new VoiceError("bad_response", "Piper sent no valid x-sample-rate header");
  }
  return { pcm: new Uint8Array(await res.arrayBuffer()), sampleRate };
}

/** Markdown answer → WAV bytes. Throws VoiceError("no_hindi_voice") if Hindi text has no voice to read it. */
export async function speak(cfg: TtsConfig, markdown: string, signal?: AbortSignal): Promise<Uint8Array> {
  const text = textForSpeech(markdown);
  const segments = splitByScript(text);
  if (!segments.length) throw new VoiceError("no_voice", "Nothing to read aloud in this answer.");
  if (segments.some((s) => s.lang === "hi") && !cfg.voices.hi) {
    throw new VoiceError("no_hindi_voice", NO_HINDI_VOICE);
  }
  if (segments.some((s) => s.lang === "en") && !cfg.voices.en) {
    throw new VoiceError("no_voice", "No English voice is configured (PIPER_VOICE_EN).");
  }

  // Sequential on purpose: Piper is CPU-bound, and order matters.
  const parts: { pcm: Uint8Array; sampleRate: number }[] = [];
  for (const seg of segments) parts.push(await synthesizePiece(cfg, cfg.voices[seg.lang]!, seg.text, signal));

  const rate = parts[0]!.sampleRate;
  const gap = silencePcm16(120, rate);
  const chunks = parts.flatMap((p, i) => [...(i ? [gap] : []), resamplePcm16(p.pcm, p.sampleRate, rate)]);
  const pcm = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    pcm.set(c, at);
    at += c.length;
  }
  return encodeWav(pcm, rate);
}

export interface PiperVoiceInfo {
  name: string;
  language: string | null;
  sampleRate: number | null;
}

export async function listVoices(cfg: Pick<TtsConfig, "url" | "fetch">, signal?: AbortSignal): Promise<PiperVoiceInfo[]> {
  const res = await (cfg.fetch ?? fetch)(`${cfg.url}/voices`, { signal, cache: "no-store" });
  if (!res.ok) throw new VoiceError("bad_response", `Piper /voices → HTTP ${res.status}`);
  return ((await res.json()) as { voices: PiperVoiceInfo[] }).voices;
}
