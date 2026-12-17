import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { addCanvasVersion, getCanvas, MAX_CANVAS_CHARS, MAX_CANVAS_VERSIONS } from "@/lib/canvas/repo";
import { getDb } from "@/lib/db/client";
import { jsonError, parseBody, rejectCrossSite, requireUser, serverError } from "@/lib/http/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  content: z.string().max(MAX_CANVAS_CHARS, `A canvas can hold up to ${MAX_CANVAS_CHARS} characters`),
  note: z.string().trim().max(120).optional(),
});

/** POST { content, note? } → save the user's edit (or a restore) as a new version. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return jsonError(404, "Canvas not found");
  const body = await parseBody(req, schema);
  if (!body.ok) return body.response;
  try {
    const db = getDb();
    const found = await getCanvas(db, auth.user.id, id);
    if (!found) return jsonError(404, "Canvas not found");
    if (found.versions.length >= MAX_CANVAS_VERSIONS) return jsonError(409, `This canvas has ${MAX_CANVAS_VERSIONS} versions — copy it into a new canvas to keep going.`);
    const v = await addCanvasVersion(db, id, { content: body.data.content, author: "user", note: body.data.note ?? "Edited" });
    return NextResponse.json({ version: v ? { n: v.n, content: v.content, author: v.author, note: v.note, createdAt: v.createdAt.toISOString() } : null });
  } catch (err) {
    return serverError(err, "api/canvas/[id]/versions");
  }
}
