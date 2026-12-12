import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin, settingsDefaults } from "@/lib/admin/guard";
import { getAppSettings } from "@/lib/admin/settings";
import { getOverview } from "@/lib/admin/stats";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { serverError } from "@/lib/http/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/admin/overview?days=14 → totals, daily activity, speed, feedback, DB size, settings. */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const days = Math.min(Math.max(Number(req.nextUrl.searchParams.get("days")) || 14, 1), 90);
  try {
    const db = getDb();
    const overview = await getOverview(db, {
      timeZone: getEnv().APP_TIMEZONE,
      days,
      settings: await getAppSettings(db, settingsDefaults()),
    });
    return NextResponse.json(overview, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return serverError(err, "api/admin/overview");
  }
}
