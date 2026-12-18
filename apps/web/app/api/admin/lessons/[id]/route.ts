import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin/guard";
import { getDb } from "@/lib/db/client";
import { refuseIfHarmful } from "@/lib/guard/http";
import { jsonError, parseBody, rejectCrossSite, serverError } from "@/lib/http/api";
import { deleteLesson, reviewLesson } from "@/lib/learning/lessons";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
const schema = z
  .object({
    shared: z.enum(["approved", "rejected"]).optional(),
    question: z.string().trim().min(3).max(600).optional(),
    answer: z.string().trim().min(1).max(1500).optional(),
  })
  .refine((v) => v.shared || v.question || v.answer, "Nothing to change");

/** PATCH → approve (used for everyone), reject (stays with its author only) or edit. */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return jsonError(404, "Lesson not found");
  const body = await parseBody(req, schema);
  if (!body.ok) return body.response;
  const refused = refuseIfHarmful([body.data.question, body.data.answer].filter(Boolean).join("\n"), auth.user.id);
  if (refused) return refused;
  try {
    const row = await reviewLesson(getDb(), id, body.data);
    return row ? NextResponse.json({ ok: true }) : jsonError(404, "Lesson not found");
  } catch (err) {
    return serverError(err, "api/admin/lessons/[id] PATCH");
  }
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return jsonError(404, "Lesson not found");
  try {
    return (await deleteLesson(getDb(), id)) ? NextResponse.json({ ok: true }) : jsonError(404, "Lesson not found");
  } catch (err) {
    return serverError(err, "api/admin/lessons/[id] DELETE");
  }
}
