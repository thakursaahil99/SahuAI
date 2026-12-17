import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { updateMemorySchema } from "@sahu/shared";
import { getDb } from "@/lib/db/client";
import { jsonError, parseBody, rejectCrossSite, requireUser, serverError } from "@/lib/http/api";
import { deleteMemory, toMemoryItem, updateMemory } from "@/lib/memory/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** PATCH /api/account/memories/:id { content } → edit one fact (only the owner's). */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;

  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return jsonError(404, "Memory not found");
  const body = await parseBody(req, updateMemorySchema);
  if (!body.ok) return body.response;
  try {
    const row = await updateMemory(getDb(), auth.user.id, id, body.data.content);
    if (row === "empty") return jsonError(400, "That note only had hidden details in it, so there's nothing to save.");
    return row ? NextResponse.json({ memory: toMemoryItem(row) }) : jsonError(404, "Memory not found");
  } catch (err) {
    return serverError(err, "api/account/memories/[id] PATCH");
  }
}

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
