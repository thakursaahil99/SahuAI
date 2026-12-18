import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin/guard";
import { getDb } from "@/lib/db/client";
import { refuseIfHarmful } from "@/lib/guard/http";
import { jsonError, parseBody, rejectCrossSite, serverError } from "@/lib/http/api";
import { createAdminLesson, listLessons, toLessonDto } from "@/lib/learning/lessons";
import { learningStatus } from "@/lib/learning/readiness";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET ?filter=pending|approved|all → lessons + how close the next training run is. */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const filter = z.enum(["pending", "approved", "all"]).catch("pending").parse(req.nextUrl.searchParams.get("filter"));
  try {
    const db = getDb();
    const [rows, status] = await Promise.all([listLessons(db, filter), learningStatus(db)]);
    return NextResponse.json({ status, lessons: rows.map(toLessonDto) }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return serverError(err, "api/admin/lessons GET");
  }
}

const schema = z.object({ question: z.string().trim().min(3).max(600), answer: z.string().trim().min(1).max(1500) });

/** POST { question, answer } → a lesson written by the admin, used for everyone right away. */
export async function POST(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const body = await parseBody(req, schema);
  if (!body.ok) return body.response;
  const refused = refuseIfHarmful(`${body.data.question}\n${body.data.answer}`, auth.user.id);
  if (refused) return refused;
  try {
    const row = await createAdminLesson(getDb(), body.data);
    return NextResponse.json({ id: row.id }, { status: 201 });
  } catch (err) {
    return serverError(err, "api/admin/lessons POST");
  }
}
