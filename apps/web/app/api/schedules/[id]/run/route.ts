import { and, eq, inArray } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { jobs } from "@/lib/db/schema";
import { jsonError, rejectCrossSite, requireUser, serverError } from "@/lib/http/api";
import { getJobRunner } from "@/lib/jobs";
import { getSchedule, queueScheduleRun } from "@/lib/schedules/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST → run this task now (to try it out). One waiting/running run per user at a time. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return jsonError(404, "Task not found");
  try {
    const db = getDb();
    const s = await getSchedule(db, auth.user.id, id);
    if (!s) return jsonError(404, "Task not found");
    const active = await db
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(eq(jobs.userId, auth.user.id), eq(jobs.kind, "scheduled"), inArray(jobs.status, ["queued", "running"])));
    if (active.length) return jsonError(429, "A task run is already waiting — try again when it's done.");
    const job = await queueScheduleRun(db, s);
    getJobRunner().enqueue(job.id);
    return NextResponse.json({ runId: job.id }, { status: 202 });
  } catch (err) {
    return serverError(err, "api/schedules/[id]/run");
  }
}
