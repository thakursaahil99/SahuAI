import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin/guard";
import { getDb } from "@/lib/db/client";
import { evalRuns, jobs } from "@/lib/db/schema";
import { getEvalRun, toEvalDto } from "@/lib/evals/repo";
import { jsonError, rejectCrossSite, serverError } from "@/lib/http/api";
import { getJobRunner } from "@/lib/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** GET → one run with every answer (failed ones first). */
export async function GET(req: NextRequest, { params }: Ctx) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return jsonError(404, "Eval not found");
  try {
    const run = await getEvalRun(getDb(), id);
    if (!run) return jsonError(404, "Eval not found");
    const results = [...run.results].sort((a, b) => Number(a.pass) - Number(b.pass) || Number(b.critical) - Number(a.critical));
    return NextResponse.json({ run: toEvalDto(run), results });
  } catch (err) {
    return serverError(err, "api/admin/evals/[id] GET");
  }
}

/** DELETE → stops a running eval, or deletes a finished one. */
export async function DELETE(req: NextRequest, { params }: Ctx) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return jsonError(404, "Eval not found");
  try {
    const db = getDb();
    const run = await getEvalRun(db, id);
    if (!run) return jsonError(404, "Eval not found");
    if (run.status !== "running") {
      await db.delete(evalRuns).where(eq(evalRuns.id, id));
      return NextResponse.json({ deleted: true });
    }
    const [job] = run.jobId ? await db.select().from(jobs).where(eq(jobs.id, run.jobId)) : [];
    if (job) await getJobRunner().cancel(job.userId, job.id);
    await db.update(evalRuns).set({ status: "cancelled", finishedAt: new Date() }).where(eq(evalRuns.id, id));
    return NextResponse.json({ stopped: true });
  } catch (err) {
    return serverError(err, "api/admin/evals/[id] DELETE");
  }
}
