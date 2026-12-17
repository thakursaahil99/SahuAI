import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin/guard";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { jsonError, parseBody, rejectCrossSite, serverError } from "@/lib/http/api";
import { getModelSetup } from "@/lib/llm";
import { describeModel, MODEL_REGISTRY, sameModel } from "@/lib/llm/registry";
import { getModelOverrides, setModelOverrides } from "@/lib/llm/model-settings";
import { modelDigest, needsGate, promotionReasons, recordPromotion } from "@/lib/evals/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const tag = z.string().trim().max(120).regex(/^[\w.:\-/]*$/, "Not a model name");
const patchSchema = z
  .object({
    /** null → back to .env (OLLAMA_CHAT_MODEL). */
    main: tag.min(1).nullable().optional(),
    /** null → back to .env, "" → no fast model. */
    fast: tag.nullable().optional(),
  })
  .refine((v) => v.main !== undefined || v.fast !== undefined, "Nothing to change");

async function snapshot() {
  const db = getDb();
  const env = getEnv();
  const [{ choice, capabilities }, overrides] = await Promise.all([getModelSetup(db), getModelOverrides(db)]);
  const installed = capabilities.installedModels;
  return {
    choice,
    defaults: { main: env.OLLAMA_CHAT_MODEL, fast: env.OLLAMA_FAST_MODEL ?? null },
    overrides,
    installed: installed?.map((t) => ({ ...describeModel(t), installedTag: t })) ?? null,
    /** Known models that aren't installed yet (with the pull command). */
    suggestions: MODEL_REGISTRY.filter((m) => !m.ollamaTag.startsWith("sahu") && !installed?.some((t) => sameModel(t, m.ollamaTag))),
    capabilities,
  };
}

/** GET → current models, installed models, suggestions and what this server can do. */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  try {
    return NextResponse.json(await snapshot(), { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return serverError(err, "api/admin/models GET");
  }
}

/**
 * PATCH { main?, fast? } → active on the next message, no restart. Only installed models.
 * Our own new versions (sahu-*) must pass the eval gate first (Phase 18).
 */
export async function PATCH(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const body = await parseBody(req, patchSchema);
  if (!body.ok) return body.response;
  try {
    const db = getDb();
    const { choice, capabilities } = await getModelSetup(db);
    const installed = capabilities.installedModels;
    if (installed === null) return jsonError(503, "Can't reach Ollama, so the installed models are unknown. Try again when it's running.");
    for (const value of [body.data.main, body.data.fast]) {
      if (value && !installed.some((t) => sameModel(t, value))) {
        return jsonError(400, `${value} isn't installed. ${needsGate(value) ? "Import it first (training/README.md, step 6)." : `Run: ollama pull ${value}`}`);
      }
    }
    const digest = (m: string) => modelDigest(getEnv().OLLAMA_URL, m);
    for (const value of [body.data.main, body.data.fast]) {
      if (!value || !needsGate(value)) continue;
      const reasons = await promotionReasons(db, { model: value, current: choice.main, digest });
      if (reasons.length) return jsonError(409, `${value} can't go live yet. ${reasons.join(" ")} See the Evals tab.`);
      await recordPromotion(db, auth.user.id, value, await digest(value));
    }
    await setModelOverrides(db, auth.user.id, body.data);
    console.info(`[admin] ${auth.user.email} changed models: ${JSON.stringify(body.data)}`);
    return NextResponse.json(await snapshot(), { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return serverError(err, "api/admin/models PATCH");
  }
}
