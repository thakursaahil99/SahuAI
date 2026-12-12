import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin/guard";
import { resetUserPassword } from "@/lib/admin/users";
import { getDb } from "@/lib/db/client";
import { jsonError, rejectCrossSite, serverError } from "@/lib/http/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/admin/users/:id/reset-password → { password } shown once.
 * Admin-assisted reset (no email API is allowed). The user is logged out everywhere.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return jsonError(404, "User not found");

  try {
    const password = await resetUserPassword(getDb(), id);
    if (!password) return jsonError(404, "User not found");
    console.info(`[admin] ${auth.user.email} reset the password of ${id}`);
    return NextResponse.json({ password }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return serverError(err, "api/admin/users/[id]/reset-password");
  }
}
