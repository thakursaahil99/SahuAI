import "server-only";
import type { VoiceFeatures } from "@sahu/shared";
import { getEnv } from "@/lib/env";
import { SlidingWindowLimiter } from "@/lib/ratelimit";
import type { SttConfig } from "./stt";
import type { TtsConfig } from "./tts";

/** Server wiring for voice (Phase 7). */

const trimUrl = (u: string) => u.replace(/\/+$/, "");

export function getSttConfig(): SttConfig | null {
  const { WHISPER_URL } = getEnv();
  return WHISPER_URL ? { url: trimUrl(WHISPER_URL) } : null;
}

export function getTtsConfig(): TtsConfig | null {
  const env = getEnv();
  if (!env.PIPER_URL) return null;
  return {
    url: trimUrl(env.PIPER_URL),
    voices: { en: env.PIPER_VOICE_EN || undefined, hi: env.PIPER_VOICE_HI || undefined },
  };
}

export function voiceFeatures(): VoiceFeatures {
  const env = getEnv();
  return { stt: !!env.WHISPER_URL, tts: !!env.PIPER_URL };
}

const g = globalThis as unknown as { __sahuSttLimiter?: SlidingWindowLimiter; __sahuTtsLimiter?: SlidingWindowLimiter };

/** Dictations per user: 60 per 10 minutes (each is a CPU-heavy whisper run). */
export function getSttLimiter(): SlidingWindowLimiter {
  g.__sahuSttLimiter ??= new SlidingWindowLimiter(60, 10 * 60 * 1000);
  return g.__sahuSttLimiter;
}

/** Read-alouds per user: 60 per 10 minutes. */
export function getTtsLimiter(): SlidingWindowLimiter {
  g.__sahuTtsLimiter ??= new SlidingWindowLimiter(60, 10 * 60 * 1000);
  return g.__sahuTtsLimiter;
}
