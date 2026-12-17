import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin/guard";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { listEvalRuns, modelDigest, needsGate, promotionReasons, startEval, toEvalDto } from "@/lib/evals/repo";
import { jsonError, parseBody, rejectCrossSite, serverError } from "@/lib/http/api";
import { getJobRunner } from "@/lib/jobs";
import { getModelSetup } from "@/lib/llm";
import { describeModel, sameModel } from "@/lib/llm/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET → scorecards, the models that can be evaluated, and what still blocks each new sahu-* version. */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  try {
    const db = getDb();
    const { choice, capabilities } = await getModelSetup(db);
    const models = (capabilities.installedModels ?? []).filter((t) => describeModel(t).capabilities.includes("chat"));
    const digest = (m: string) => modelDigest(getEnv().OLLAMA_URL, m);
    const candidates = await Promise.all(
      models
        .filter((m) => needsGate(m) && !sameModel(m, choice.main))
        .map(async (model) => ({ model, reasons: await promotionReasons(db, { model, current: choice.main, digest }) })),
    );
    return NextResponse.json({ current: choice.main, models, candidates, runs: (await listEvalRuns(db)).map(toEvalDto) }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return serverError(err, "api/admin/evals GET");
  }
}

const startSchema = z.object({ model: z.string().trim().min(1).max(120), mode: z.enum(["quick", "full"]) });

/** POST { model, mode } → runs the eval in the background. */
export async function POST(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const body = await parseBody(req, startSchema);
  if (!body.ok) return body.response;
  try {
    const db = getDb();
    const { capabilities } = await getModelSetup(db);
    if (!capabilities.installedModels?.some((t) => sameModel(t, body.data.model))) return jsonError(400, `${body.data.model} isn't installed in Ollama.`);
    const started = await startEval(db, auth.user.id, { ...body.data, digest: await modelDigest(getEnv().OLLAMA_URL, body.data.model) });
    if (started === "busy") return jsonError(409, "An eval is already running. Wait for it, or stop it first.");
    getJobRunner().enqueue(started.job.id);
    return NextResponse.json({ run: toEvalDto(started.run) }, { status: 201 });
  } catch (err) {
    return serverError(err, "api/admin/evals POST");
  }
}
