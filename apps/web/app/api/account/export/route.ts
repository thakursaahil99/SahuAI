import { NextResponse, type NextRequest } from "next/server";
import { exportAccount } from "@/lib/account/service";
import { getDb } from "@/lib/db/client";
import { jsonError, requireUser, serverError } from "@/lib/http/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/account/export → downloads all of the user's data as one JSON file (§4.6). */
export async function GET(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  try {
    const data = await exportAccount(getDb(), auth.user.id);
    if (!data) return jsonError(404, "Account not found");
    const day = new Date().toISOString().slice(0, 10);
    return new NextResponse(JSON.stringify(data, null, 2), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="sahu-ai-export-${day}.json"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return serverError(err, "api/account/export");
  }
}
