import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { feedbackSchema } from "@sahu/shared";
import { setFeedback } from "@/lib/conversations/repo";
import { getDb } from "@/lib/db/client";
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
    return ok ? NextResponse.json({ ok: true }) : jsonError(404, "Message not found.");
  } catch (err) {
    return serverError(err, "api/messages/[id]/feedback");
  }
}
