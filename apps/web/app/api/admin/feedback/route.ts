import { NextResponse, type NextRequest } from "next/server";
import { feedbackQuerySchema } from "@sahu/shared";
import { listFeedback } from "@/lib/admin/feedback";
import { requireAdmin } from "@/lib/admin/guard";
import { getDb } from "@/lib/db/client";
import { serverError, validate } from "@/lib/http/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/admin/feedback?value=all|up|down&limit=30&before=<iso> → rated answers with their question. */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const q = validate(feedbackQuerySchema, Object.fromEntries(req.nextUrl.searchParams));
  if (!q.ok) return q.response;
  try {
    return NextResponse.json({ items: await listFeedback(getDb(), q.data) }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return serverError(err, "api/admin/feedback");
  }
}
