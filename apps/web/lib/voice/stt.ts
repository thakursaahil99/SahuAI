import type { SttLanguage, SttResult } from "@sahu/shared";
import { cleanTranscript } from "./text";

/**
 * Speech-to-text via our own whisper.cpp server (build prompt §4.5). Audio never leaves
 * our network. The browser already sends 16 kHz mono 16-bit WAV, so the server needs
 * no ffmpeg (`--convert` stays off).
 */

export class VoiceError extends Error {
  constructor(
    readonly code: "unreachable" | "bad_response" | "no_hindi_voice" | "no_voice",
    message: string,
  ) {
    super(message);
    this.name = "VoiceError";
  }
}

export interface SttConfig {
  url: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

interface WhisperJson {
  text?: string;
  /** Full English name, e.g. "english", "hindi", "urdu". */
  language?: string;
  detected_language?: string;
  /** ISO code → probability, e.g. { hi: 0.8, ur: 0.15 }. */
  language_probabilities?: Record<string, number>;
  error?: string;
}

const LANGUAGE_NAMES: Record<string, string> = {
  english: "en", hindi: "hi", urdu: "ur", punjabi: "pa", bengali: "bn", marathi: "mr", gujarati: "gu",
  tamil: "ta", telugu: "te", kannada: "kn", malayalam: "ml", nepali: "ne", sanskrit: "sa",
};

/** whisper.cpp names the language ("english"); we use ISO 639-1 codes ("en"). */
export function languageCode(body: WhisperJson): string | null {
  const probs = Object.entries(body.language_probabilities ?? {});
  if (probs.length) return probs.reduce((a, b) => (b[1] > a[1] ? b : a))[0].toLowerCase();
  const name = (body.detected_language ?? body.language ?? "").trim().toLowerCase();
  if (!name) return null;
  return LANGUAGE_NAMES[name] ?? (name.length <= 3 ? name : null);
}

async function inference(cfg: SttConfig, wav: Uint8Array, language: string, signal?: AbortSignal): Promise<WhisperJson> {
  const f = cfg.fetch ?? fetch;
  const form = new FormData();
  form.append("file", new Blob([wav as BlobPart], { type: "audio/wav" }), "audio.wav");
  form.append("response_format", "verbose_json");
  form.append("language", language);
  form.append("temperature", "0.0");
  form.append("temperature_inc", "0.2");
  form.append("no_timestamps", "true");
  const timeout = AbortSignal.timeout(cfg.timeoutMs ?? 120_000);
  let res: Response;
  try {
    res = await f(`${cfg.url}/inference`, {
      method: "POST",
      body: form,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new VoiceError("unreachable", `whisper.cpp not reachable at ${cfg.url}: ${err instanceof Error ? err.message : err}`);
  }
  const body = (await res.json().catch(() => null)) as WhisperJson | null;
  if (!res.ok || !body || body.error) {
    throw new VoiceError("bad_response", `whisper.cpp → HTTP ${res.status}${body?.error ? `: ${body.error}` : ""}`);
  }
  return body;
}

export async function transcribe(
  cfg: SttConfig,
  wav: Uint8Array,
  language: SttLanguage = "auto",
  signal?: AbortSignal,
): Promise<SttResult> {
  let body = await inference(cfg, wav, language, signal);
  let detected = languageCode(body);
  // Spoken Hindi is often "detected" as Urdu, which comes back in Perso-Arabic script that
  // our users can't read. Hindi and Urdu sound alike, so ask again for Hindi (Devanagari).
  if (language === "auto" && detected === "ur") {
    body = await inference(cfg, wav, "hi", signal);
    detected = "hi";
  }
  return { text: cleanTranscript(body.text ?? ""), language: language === "auto" ? detected : language };
}
