"use client";

import { Loader2, Mic, Square, Volume2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { MAX_STT_SECONDS, NO_HINDI_VOICE, STT_SAMPLE_RATE, type SttLanguage, type SttResult } from "@sahu/shared";
import { textForSpeech } from "@/lib/voice/text";
import { encodeWav, floatToPcm16 } from "@/lib/voice/wav";
import { apiFetch, errorMessage } from "./api-fetch";

/**
 * Voice (build prompt §4.5, Phase 7).
 * 🎤 records in the browser, converts to 16 kHz mono WAV here, and sends it to our own
 * whisper.cpp via /api/voice/stt. 🔊 asks our own Piper (via /api/voice/tts) to read an
 * answer aloud. No audio or text goes to any outside service.
 */

// ───────────────────────── 🎤 dictation ─────────────────────────

type MicState = "idle" | "recording" | "transcribing";

/** Browser recording (webm/opus, mp4/aac, …) → 16 kHz mono 16-bit WAV for whisper.cpp. */
async function toWav16k(blob: Blob): Promise<Uint8Array> {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  try {
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    const frames = Math.max(1, Math.ceil(decoded.duration * STT_SAMPLE_RATE));
    const offline = new OfflineAudioContext(1, frames, STT_SAMPLE_RATE);
    const src = offline.createBufferSource();
    src.buffer = decoded; // multi-channel input is mixed down to mono by the 1-channel context
    src.connect(offline.destination);
    src.start();
    const rendered = await offline.startRendering();
    return encodeWav(floatToPcm16(rendered.getChannelData(0)), STT_SAMPLE_RATE);
  } finally {
    void ctx.close();
  }
}

function micError(err: unknown): string {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError" || name === "SecurityError")
    return "Microphone permission was denied. Allow it in the browser's site settings.";
  if (name === "NotFoundError") return "No microphone found.";
  if (name === "EncodingError") return "Couldn't read that recording — please try again.";
  return err instanceof Error ? err.message : "Recording failed.";
}

/** 🎤 button: click to start, click again to stop and transcribe. */
export function MicButton({
  onText,
  language = "auto",
  disabled,
}: {
  onText: (text: string) => void;
  language?: SttLanguage;
  disabled?: boolean;
}) {
  const [state, setState] = useState<MicState>("idle");
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<{ recorder: MediaRecorder; stream: MediaStream; timer: number; cancelled: boolean } | null>(null);

  useEffect(() => {
    if (!error) return;
    const t = window.setTimeout(() => setError(null), 6000);
    return () => window.clearTimeout(t);
  }, [error]);

  // Leaving the page mid-recording: release the microphone.
  useEffect(
    () => () => {
      const r = rec.current;
      if (!r) return;
      r.cancelled = true;
      window.clearInterval(r.timer);
      if (r.recorder.state !== "inactive") r.recorder.stop();
      r.stream.getTracks().forEach((t) => t.stop());
    },
    [],
  );

  const transcribe = async (blob: Blob) => {
    setState("transcribing");
    try {
      const wav = await toWav16k(blob);
      const res = await apiFetch(`/api/voice/stt?lang=${language}`, {
        method: "POST",
        headers: { "content-type": "audio/wav" },
        body: wav as BodyInit,
      });
      if (!res.ok) throw new Error(await errorMessage(res));
      const { text } = (await res.json()) as SttResult;
      if (text) onText(text);
      else setError("Didn't catch any words — please try again, a little closer to the mic.");
    } catch (err) {
      setError(micError(err));
    } finally {
      setState("idle");
    }
  };

  const start = async () => {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Voice typing needs a secure page (https or localhost) and a modern browser.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      recorder.onstop = () => {
        const r = rec.current;
        rec.current = null;
        stream.getTracks().forEach((t) => t.stop());
        if (r) window.clearInterval(r.timer);
        if (r?.cancelled) return;
        void transcribe(new Blob(chunks, { type: recorder.mimeType }));
      };
      const startedAt = Date.now();
      const timer = window.setInterval(() => {
        const s = Math.floor((Date.now() - startedAt) / 1000);
        setSeconds(s);
        if (s >= MAX_STT_SECONDS) recorder.stop();
      }, 250);
      rec.current = { recorder, stream, timer, cancelled: false };
      setSeconds(0);
      recorder.start();
      setState("recording");
    } catch (err) {
      setError(micError(err));
      setState("idle");
    }
  };

  const stop = () => rec.current?.recorder.stop();

  const label =
    state === "recording" ? "Stop and transcribe" : state === "transcribing" ? "Transcribing…" : "Voice typing (Hindi, Hinglish or English)";
  return (
    <div className="relative">
      <button
        type="button"
        disabled={disabled || state === "transcribing"}
        onClick={() => (state === "recording" ? stop() : void start())}
        aria-label={label}
        aria-pressed={state === "recording"}
        title={label}
        className={`inline-flex h-8 items-center gap-1.5 rounded-full px-2 text-sm ring-1 transition-colors disabled:opacity-50 ${
          state === "recording" ? "bg-fail/15 text-fail ring-fail/50" : "text-muted ring-white/10 hover:text-ink"
        }`}
      >
        {state === "recording" ? (
          <>
            <Square className="size-3.5 fill-current" aria-hidden />
            <span className="font-mono text-xs tabular-nums">
              {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
            </span>
          </>
        ) : state === "transcribing" ? (
          <Loader2 className="size-4 animate-spin" aria-hidden />
        ) : (
          <Mic className="size-4" aria-hidden />
        )}
      </button>
      <span className="sr-only" aria-live="polite">
        {state === "recording" ? "Recording" : state === "transcribing" ? "Transcribing" : ""}
      </span>
      {error && (
        <p
          role="alert"
          className="absolute bottom-full left-0 z-20 mb-2 w-64 rounded-xl border border-fail/40 bg-panel px-3 py-2 text-xs shadow-lg"
        >
          {error}
        </p>
      )}
    </div>
  );
}

// ───────────────────────── 🔊 read aloud ─────────────────────────

/** One answer plays at a time across the page. */
let current: { audio: HTMLAudioElement | null; stop: () => void } | null = null;
/** Recently spoken answers (text → audio URL), so replay is instant. */
const cache = new Map<string, string>();

function remember(text: string, url: string) {
  cache.set(text, url);
  if (cache.size > 8) {
    const [oldText, oldUrl] = cache.entries().next().value!;
    cache.delete(oldText);
    URL.revokeObjectURL(oldUrl);
  }
}

/**
 * When the server has no Hindi voice: use a Hindi voice that is installed ON this device
 * (`localService`). Network voices are never used — they would send the text to another company.
 */
function speakOnDevice(text: string, onEnd: () => void): (() => void) | null {
  if (typeof speechSynthesis === "undefined") return null;
  const voice = speechSynthesis.getVoices().find((v) => v.localService && /^hi([-_]|$)/i.test(v.lang));
  if (!voice) return null;
  const u = new SpeechSynthesisUtterance(textForSpeech(text));
  u.voice = voice;
  u.lang = voice.lang;
  u.onend = onEnd;
  u.onerror = onEnd;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
  return () => speechSynthesis.cancel();
}

/** 🔊 button under an answer. */
export function SpeakButton({ text }: { text: string }) {
  const [state, setState] = useState<"idle" | "loading" | "playing">("idle");
  const [error, setError] = useState<string | null>(null);
  const mine = useRef<{ audio: HTMLAudioElement | null; stop: () => void } | null>(null);

  useEffect(() => {
    if (!error) return;
    const t = window.setTimeout(() => setError(null), 6000);
    return () => window.clearTimeout(t);
  }, [error]);

  useEffect(() => () => mine.current?.stop(), []);

  const play = async () => {
    current?.stop();
    setError(null);
    setState("loading");
    const handle = { audio: null as HTMLAudioElement | null, stop: () => {} };
    const finish = () => {
      if (current === handle) current = null;
      if (mine.current === handle) mine.current = null;
      setState("idle");
    };
    handle.stop = () => {
      handle.audio?.pause();
      finish();
    };
    current = handle;
    mine.current = handle;
    try {
      let url = cache.get(text);
      if (!url) {
        const res = await apiFetch("/api/voice/tts", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text }),
        });
        if (res.status === 422) {
          const body = (await res.clone().json().catch(() => null)) as { code?: string } | null;
          if (body?.code === NO_HINDI_VOICE) {
            if (current !== handle) return;
            const cancel = speakOnDevice(text, finish);
            if (!cancel) throw new Error("This answer is in Hindi, and no Hindi voice is installed on this server or device yet.");
            handle.stop = () => {
              cancel();
              finish();
            };
            setState("playing");
            return;
          }
        }
        if (!res.ok) throw new Error(await errorMessage(res));
        url = URL.createObjectURL(await res.blob());
        remember(text, url);
      }
      if (current !== handle) return; // another answer started meanwhile
      const audio = new Audio(url);
      handle.audio = audio;
      audio.onended = finish;
      audio.onerror = () => {
        setError("Couldn't play the audio.");
        finish();
      };
      await audio.play();
      setState("playing");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Read-aloud failed.");
      finish();
    }
  };

  const label = state === "playing" ? "Stop reading" : state === "loading" ? "Preparing audio…" : "Read aloud";
  return (
    <span className="relative inline-flex">
      <button
        type="button"
        onClick={() => (state === "idle" ? void play() : mine.current?.stop())}
        aria-label={label}
        title={label}
        className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs hover:bg-white/5 ${
          state === "playing" ? "text-primary-2" : "text-muted hover:text-ink"
        }`}
      >
        {state === "loading" ? (
          <Loader2 className="size-3.5 animate-spin" aria-hidden />
        ) : state === "playing" ? (
          <VolumeX className="size-3.5" aria-hidden />
        ) : (
          <Volume2 className="size-3.5" aria-hidden />
        )}
        <span className="sr-only">{label}</span>
      </button>
      {error && (
        <span role="alert" className="absolute bottom-full left-0 z-20 mb-1 w-64 rounded-xl border border-fail/40 bg-panel px-3 py-2 text-xs shadow-lg">
          {error}
        </span>
      )}
    </span>
  );
}
