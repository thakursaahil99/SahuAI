import { NextResponse, type NextRequest } from "next/server";
import { MAX_STT_BYTES, MAX_STT_SECONDS, STT_SAMPLE_RATE, type SttLanguage } from "@sahu/shared";
import { jsonError, rejectCrossSite, requireUser, serverError } from "@/lib/http/api";
import { getSttConfig, getSttLimiter } from "@/lib/voice";
import { VoiceError, transcribe } from "@/lib/voice/stt";
import { parseWav } from "@/lib/voice/wav";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LANGS: readonly SttLanguage[] = ["auto", "hi", "en"];

/**
 * POST audio/wav (16 kHz mono 16-bit, made by the browser) ?lang=auto|hi|en → { text, language }.
 * The audio goes only to our own whisper.cpp server and is not stored.
 */
export async function POST(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;

  const cfg = getSttConfig();
  if (!cfg) return jsonError(404, "Voice typing isn't set up on this server (WHISPER_URL).");

  if (Number(req.headers.get("content-length") ?? 0) > MAX_STT_BYTES) {
    return jsonError(413, `Recordings can be at most ${MAX_STT_SECONDS / 60} minutes long.`);
  }
  const limiter = getSttLimiter();
  const limit = limiter.check(auth.user.id);
  if (!limit.ok) {
    return jsonError(429, "Too many voice messages — please wait a minute.", { "Retry-After": String(limit.retryAfterSec) });
  }

  const langParam = req.nextUrl.searchParams.get("lang") ?? "auto";
  const language = (LANGS as readonly string[]).includes(langParam) ? (langParam as SttLanguage) : "auto";

  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length > MAX_STT_BYTES) return jsonError(413, `Recordings can be at most ${MAX_STT_SECONDS / 60} minutes long.`);
  const wav = parseWav(bytes);
  if (!wav || wav.channels !== 1 || wav.bitsPerSample !== 16 || wav.sampleRate !== STT_SAMPLE_RATE) {
    return jsonError(415, "Expected a 16 kHz mono WAV recording.");
  }
  if (wav.durationSec < 0.3) return jsonError(400, "That recording was too short — hold the mic a little longer.");
  if (wav.durationSec > MAX_STT_SECONDS + 1) return jsonError(413, `Recordings can be at most ${MAX_STT_SECONDS / 60} minutes long.`);

  limiter.hit(auth.user.id);
  try {
    const result = await transcribe(cfg, bytes, language, req.signal);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof VoiceError) {
      console.error("[voice/stt]", err.message);
      return jsonError(503, "The speech-to-text server isn't responding right now — please type instead, or try again soon.");
    }
    return serverError(err, "api/voice/stt");
  }
}
