import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { jsonError, rejectCrossSite, requireUser, serverError } from "@/lib/http/api";
import { revokeApiToken } from "@/lib/mcp/tokens";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** DELETE /api/account/tokens/:id → revoke a token right away. */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return jsonError(404, "Token not found");
  try {
    return (await revokeApiToken(getDb(), auth.user.id, id)) ? NextResponse.json({ ok: true }) : jsonError(404, "Token not found");
  } catch (err) {
    return serverError(err, "api/account/tokens/[id]");
  }
}
