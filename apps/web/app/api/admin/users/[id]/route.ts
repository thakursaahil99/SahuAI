import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { setRoleSchema } from "@sahu/shared";
import { requireAdmin } from "@/lib/admin/guard";
import { setUserRole } from "@/lib/admin/users";
import { getDb } from "@/lib/db/client";
import { jsonError, parseBody, rejectCrossSite, serverError } from "@/lib/http/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** PATCH /api/admin/users/:id { role } → make admin / remove admin. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return jsonError(404, "User not found");
  const body = await parseBody(req, setRoleSchema);
  if (!body.ok) return body.response;

  try {
    const result = await setUserRole(getDb(), id, body.data.role);
    if (result === "not_found") return jsonError(404, "User not found");
    if (result === "last_admin") return jsonError(409, "This is the only admin. Make someone else an admin first.");
    console.info(`[admin] ${auth.user.email} set role of ${id} to ${body.data.role}`);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return serverError(err, "api/admin/users/[id]");
  }
}
