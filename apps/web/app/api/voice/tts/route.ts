import { type NextRequest } from "next/server";
import { z } from "zod";
import { NO_HINDI_VOICE } from "@sahu/shared";
import { jsonError, parseBody, rejectCrossSite, requireUser, serverError } from "@/lib/http/api";
import { getTtsConfig, getTtsLimiter } from "@/lib/voice";
import { VoiceError } from "@/lib/voice/stt";
import { speak } from "@/lib/voice/tts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Raw answer Markdown; code, links and citations are stripped before speaking. */
const ttsSchema = z.object({ text: z.string().trim().min(1, "Nothing to read aloud").max(40_000) });

/** POST { text } → audio/wav, spoken by our own Piper server (Hindi or English voice picked per sentence). */
export async function POST(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;

  const cfg = getTtsConfig();
  if (!cfg) return jsonError(404, "Read-aloud isn't set up on this server (PIPER_URL).");

  const body = await parseBody(req, ttsSchema);
  if (!body.ok) return body.response;

  const limiter = getTtsLimiter();
  const limit = limiter.check(auth.user.id);
  if (!limit.ok) {
    return jsonError(429, "Too many read-alouds — please wait a minute.", { "Retry-After": String(limit.retryAfterSec) });
  }
  limiter.hit(auth.user.id);

  try {
    const wav = await speak(cfg, body.data.text, req.signal);
    return new Response(wav as BodyInit, {
      headers: { "content-type": "audio/wav", "content-length": String(wav.length), "Cache-Control": "private, no-store" },
    });
  } catch (err) {
    if (err instanceof VoiceError) {
      if (err.code === "no_hindi_voice") {
        return Response.json(
          { error: "No Hindi voice is installed on this server yet.", code: NO_HINDI_VOICE },
          { status: 422 },
        );
      }
      if (err.code === "no_voice") return jsonError(422, err.message);
      console.error("[voice/tts]", err.message);
      return jsonError(503, "The read-aloud server isn't responding right now — please try again soon.");
    }
    return serverError(err, "api/voice/tts");
  }
}
