import { NextResponse, type NextRequest } from "next/server";
import { updateAppSettingsSchema } from "@sahu/shared";
import { requireAdmin, settingsDefaults } from "@/lib/admin/guard";
import { getAppSettings, updateAppSettings } from "@/lib/admin/settings";
import { getDb } from "@/lib/db/client";
import { parseBody, rejectCrossSite, serverError } from "@/lib/http/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET → effective settings (admin overrides, else .env). */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  try {
    return NextResponse.json(await getAppSettings(getDb(), settingsDefaults()), { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return serverError(err, "api/admin/settings GET");
  }
}

/** PATCH { signupMode?, chatDailyLimit? } → takes effect immediately, no restart. */
export async function PATCH(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const body = await parseBody(req, updateAppSettingsSchema);
  if (!body.ok) return body.response;
  try {
    const settings = await updateAppSettings(getDb(), auth.user.id, body.data, settingsDefaults());
    console.info(`[admin] ${auth.user.email} changed settings: ${JSON.stringify(body.data)}`);
    return NextResponse.json(settings, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return serverError(err, "api/admin/settings PATCH");
  }
}
