import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { jsonError, rejectCrossSite, requireUser, serverError } from "@/lib/http/api";
import { deleteMemory } from "@/lib/memory/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** DELETE /api/account/memories/:id → forget one fact (only the owner's). */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;

  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return jsonError(404, "Memory not found");
  try {
    const ok = await deleteMemory(getDb(), auth.user.id, id);
    return ok ? NextResponse.json({ ok: true }) : jsonError(404, "Memory not found");
  } catch (err) {
    return serverError(err, "api/account/memories/[id]");
  }
}
