import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db/client";
import { requireUser, serverError } from "@/lib/http/api";
import { getModelSetup } from "@/lib/llm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET → which features work on this server (build prompt §14.1), so the UI can grey out
 * what can't run ("Not available on this server") instead of failing. No hardware details
 * for ordinary users — just the flags and the model names.
 */
export async function GET(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  try {
    const { choice, capabilities } = await getModelSetup(getDb());
    return NextResponse.json(
      { model: choice.main, fastModel: choice.fast ?? null, features: capabilities.features },
      { headers: { "Cache-Control": "private, max-age=30" } },
    );
  } catch (err) {
    return serverError(err, "api/capabilities GET");
  }
}
