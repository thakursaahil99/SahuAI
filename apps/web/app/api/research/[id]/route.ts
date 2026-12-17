import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db/client";
import { jsonError, rejectCrossSite, requireUser, serverError } from "@/lib/http/api";
import { getJobRunner } from "@/lib/jobs";
import { deleteResearch, getResearch, toResearchDto } from "@/lib/research/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f-]{36}$/i;

/** GET → one report with live progress / the finished Markdown. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!UUID.test(id)) return jsonError(404, "Not found");
  try {
    const job = await getResearch(getDb(), auth.user.id, id);
    if (!job) return jsonError(404, "Not found");
    return NextResponse.json({ job: toResearchDto(job) }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return serverError(err, "api/research/[id] GET");
  }
}

/** DELETE → cancels it if still running, then deletes it. */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!UUID.test(id)) return jsonError(404, "Not found");
  try {
    await getJobRunner().cancel(auth.user.id, id);
    const ok = await deleteResearch(getDb(), auth.user.id, id);
    return ok ? new NextResponse(null, { status: 204 }) : jsonError(404, "Not found");
  } catch (err) {
    return serverError(err, "api/research/[id] DELETE");
  }
}
