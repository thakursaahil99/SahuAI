import { NextResponse, type NextRequest } from "next/server";
import { buildHealthReport } from "@/lib/health/report";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

/**
 * GET /api/health          → full dependency report (DB, Ollama, models, SearXNG)
 * GET /api/health?deep=1   → also runs a real SearXNG JSON search
 * GET /api/health?live=1   → liveness only (used by the Docker healthcheck, so the
 *                            web container stays "healthy" while models download)
 *
 * Returns 503 when any check fails, so uptime monitors can alert on status code.
 */
export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;

  if (params.get("live") === "1") {
    return NextResponse.json({ status: "ok" }, { headers: noStore });
  }

  const report = await buildHealthReport({ deep: params.get("deep") === "1" });
  return NextResponse.json(report, {
    status: report.status === "down" ? 503 : 200,
    headers: noStore,
  });
}
