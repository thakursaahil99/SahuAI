import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin } from "@/lib/admin/guard";
import { deleteInvite } from "@/lib/admin/invites";
import { getDb } from "@/lib/db/client";
import { jsonError, rejectCrossSite, serverError } from "@/lib/http/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** DELETE /api/admin/invites/:code → removes an unused code (used ones are kept as a record). */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const { code } = await params;
  if (code.length > 64) return jsonError(404, "Invite not found");
  try {
    return (await deleteInvite(getDb(), code))
      ? NextResponse.json({ ok: true })
      : jsonError(404, "Invite not found, or it has already been used");
  } catch (err) {
    return serverError(err, "api/admin/invites/[code]");
  }
}
