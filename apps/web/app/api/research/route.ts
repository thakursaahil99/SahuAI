import { refuseIfHarmful } from "@/lib/guard/http";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { jsonError, parseBody, rejectCrossSite, requireUser, serverError } from "@/lib/http/api";
import { getJobRunner } from "@/lib/jobs";
import { createResearch, listResearch, researchUsage, toResearchDto } from "@/lib/research/repo";
import { isSearchConfigured } from "@/lib/search";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const createSchema = z.object({ question: z.string().trim().min(8, "Ask a fuller question").max(1000) });

/** GET → my research reports (newest first, without the report text). */
export async function GET(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  try {
    const rows = await listResearch(getDb(), auth.user.id);
    return NextResponse.json({ jobs: rows.map((j) => toResearchDto(j, false)) }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return serverError(err, "api/research GET");
  }
}

/** POST { question } → starts a background report (you can close the app; a notification comes when done). */
export async function POST(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const body = await parseBody(req, createSchema);
  if (!body.ok) return body.response;
  const refused = refuseIfHarmful(body.data.question, auth.user.id);
  if (refused) return refused;
  if (!isSearchConfigured()) return jsonError(503, "Web search is turned off on this server, so research can't run.");
  try {
    const db = getDb();
    const env = getEnv();
    const usage = await researchUsage(db, auth.user.id);
    if (auth.user.role !== "admin" && usage.today >= env.RESEARCH_PER_DAY) {
      return jsonError(429, `You've started ${env.RESEARCH_PER_DAY} research reports today — try again tomorrow.`);
    }
    if (usage.active >= 3) return jsonError(429, "You already have 3 reports in progress. Wait for one to finish.");
    const job = await createResearch(db, auth.user.id, body.data.question);
    getJobRunner().enqueue(job.id);
    return NextResponse.json({ job: toResearchDto(job) }, { status: 201 });
  } catch (err) {
    return serverError(err, "api/research POST");
  }
}
