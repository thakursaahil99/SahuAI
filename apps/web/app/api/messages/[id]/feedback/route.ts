import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { feedbackSchema } from "@sahu/shared";
import { setFeedback } from "@/lib/conversations/repo";
import { getDb } from "@/lib/db/client";
import { notifyAdminsIfTrainingReady } from "@/lib/learning/readiness";
import { syncLessonFromFeedback } from "@/lib/learning/lessons";
import { jsonError, parseBody, rejectCrossSite, requireUser, serverError } from "@/lib/http/api";

export const runtime = "nodejs";

/** POST { value: 1 | -1 | 0, better? } → 👍 / 👎 (with an optional better answer) / clear, on the user's own answers (§8.4, §14.11). */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return jsonError(404, "Message not found.");

  const body = await parseBody(req, feedbackSchema);
  if (!body.ok) return body.response;

  try {
    const ok = await setFeedback(getDb(), auth.user.id, id, body.data.value, body.data.better);
    if (!ok) return jsonError(404, "Message not found.");
    // 🎓 A better answer becomes a lesson Sahu uses for similar questions from now on.
    const lesson = await syncLessonFromFeedback(getDb(), auth.user.id, id);
    if (lesson === "pending") void notifyAdminsIfTrainingReady(getDb()).catch(() => undefined);
    return NextResponse.json({ ok: true, lesson });
  } catch (err) {
    return serverError(err, "api/messages/[id]/feedback");
  }
}
