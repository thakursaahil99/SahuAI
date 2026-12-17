import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { CANVAS_KINDS, createCanvas, getCanvas, guessKind, listCanvases, MAX_CANVAS_CHARS, toCanvasDto } from "@/lib/canvas/repo";
import { getDb } from "@/lib/db/client";
import { parseBody, rejectCrossSite, requireUser, serverError } from "@/lib/http/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const createSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  kind: z.enum(CANVAS_KINDS).optional(),
  language: z.string().trim().max(30).nullish(),
  content: z.string().max(MAX_CANVAS_CHARS, `A canvas can hold up to ${MAX_CANVAS_CHARS} characters`),
  conversationId: z.uuid().nullish(),
});

/** GET → my canvases (newest first, without content). */
export async function GET(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  try {
    const rows = await listCanvases(getDb(), auth.user.id);
    return NextResponse.json({
      canvases: rows.map((c) => ({ id: c.id, title: c.title, kind: c.kind, updatedAt: c.updatedAt.toISOString() })),
    });
  } catch (err) {
    return serverError(err, "api/canvas GET");
  }
}

/** POST { content, title?, kind?, language?, conversationId? } → a new canvas (version 1). */
export async function POST(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const body = await parseBody(req, createSchema);
  if (!body.ok) return body.response;
  try {
    const db = getDb();
    const { content, language } = body.data;
    const kind = body.data.kind ?? guessKind(content, language);
    const firstLine = content.split("\n").find((l) => l.trim())?.replace(/^#+\s*|<[^>]+>/g, "").trim();
    const title = body.data.title ?? (firstLine?.slice(0, 80) || "Untitled canvas");
    const canvas = await createCanvas(db, auth.user.id, { title, kind, language, content, conversationId: body.data.conversationId });
    const full = await getCanvas(db, auth.user.id, canvas.id);
    return NextResponse.json({ canvas: toCanvasDto(full!.canvas, full!.versions) }, { status: 201 });
  } catch (err) {
    return serverError(err, "api/canvas POST");
  }
}
