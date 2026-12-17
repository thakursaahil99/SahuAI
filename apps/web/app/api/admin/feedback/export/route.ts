import { NextResponse, type NextRequest } from "next/server";
import { exportPreferenceJsonl, exportTrainingJsonl } from "@/lib/admin/feedback";
import { requireAdmin } from "@/lib/admin/guard";
import { getDb } from "@/lib/db/client";
import { serverError } from "@/lib/http/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/feedback/export → training JSONL download (§4.7, §8.4).
 * Only 👍 answers from users who opted in to training. Same format as
 * training/data/*.jsonl, so it can go straight into the next fine-tune
 * (check it with training/scripts/validate-data.mjs first).
 * ?format=dpo → preference pairs instead (👎 answer + the user's better version) for notebook 05.
 */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const dpo = req.nextUrl.searchParams.get("format") === "dpo";
  try {
    const out = await (dpo ? exportPreferenceJsonl(getDb()) : exportTrainingJsonl(getDb()));
    console.info(`[admin] ${auth.user.email} exported ${out.examples} training examples`);
    const day = new Date().toISOString().slice(0, 10);
    return new NextResponse(out.jsonl, {
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Content-Disposition": `attachment; filename="sahu-${dpo ? "preferences" : "feedback"}-${day}.jsonl"`,
        "Cache-Control": "no-store",
        "X-Examples": String(out.examples),
        "X-Skipped": String(out.skipped),
      },
    });
  } catch (err) {
    return serverError(err, "api/admin/feedback/export");
  }
}
