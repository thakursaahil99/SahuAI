/** Voice (build prompt §4.5, Phase 7). Shared by the API and the UI. */

/** whisper.cpp wants 16 kHz mono 16-bit PCM; the browser converts the recording before upload. */
export const STT_SAMPLE_RATE = 16_000;

/** Longest dictation we accept (CPU transcription of 2 min takes a while already). */
export const MAX_STT_SECONDS = 120;

/** 16 kHz × 2 bytes × MAX_STT_SECONDS + header slack. */
export const MAX_STT_BYTES = STT_SAMPLE_RATE * 2 * MAX_STT_SECONDS + 1024;

/** Longest text read aloud in one go (after markdown/code is stripped). */
export const MAX_TTS_CHARS = 4000;

/** Spoken-language hint for dictation. "auto" lets whisper detect it. */
export type SttLanguage = "auto" | "hi" | "en";

export interface SttResult {
  text: string;
  /** Language whisper heard (ISO 639-1), when it says. */
  language: string | null;
}

/** What this server can do with voice (each part is optional and off until configured). */
export interface VoiceFeatures {
  /** whisper.cpp configured → 🎤 mic button. */
  stt: boolean;
  /** Piper configured → 🔊 button on answers. */
  tts: boolean;
}

/** Error code when the answer contains Hindi but no Hindi voice is installed. */
export const NO_HINDI_VOICE = "no_hindi_voice";
