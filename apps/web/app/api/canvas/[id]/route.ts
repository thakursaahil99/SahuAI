import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { deleteCanvas, getCanvas, renameCanvas, toCanvasDto } from "@/lib/canvas/repo";
import { getDb } from "@/lib/db/client";
import { jsonError, parseBody, rejectCrossSite, requireUser, serverError } from "@/lib/http/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
const notFound = () => jsonError(404, "Canvas not found");

export async function GET(req: NextRequest, { params }: Ctx) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return notFound();
  try {
    const found = await getCanvas(getDb(), auth.user.id, id);
    return found ? NextResponse.json({ canvas: toCanvasDto(found.canvas, found.versions) }) : notFound();
  } catch (err) {
    return serverError(err, "api/canvas/[id] GET");
  }
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return notFound();
  const body = await parseBody(req, z.object({ title: z.string().trim().min(1).max(120) }));
  if (!body.ok) return body.response;
  try {
    return (await renameCanvas(getDb(), auth.user.id, id, body.data.title)) ? NextResponse.json({ ok: true }) : notFound();
  } catch (err) {
    return serverError(err, "api/canvas/[id] PATCH");
  }
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return notFound();
  try {
    return (await deleteCanvas(getDb(), auth.user.id, id)) ? NextResponse.json({ ok: true }) : notFound();
  } catch (err) {
    return serverError(err, "api/canvas/[id] DELETE");
  }
}
