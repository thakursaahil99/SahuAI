import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { knowledgeBasePatchSchema } from "@sahu/shared";
import { getDb } from "@/lib/db/client";
import { jsonError, parseBody, rejectCrossSite, requireUser, serverError } from "@/lib/http/api";
import { getFileStore } from "@/lib/rag";
import { deleteKnowledgeBase, updateKnowledgeBase } from "@/lib/rag/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const NOT_FOUND = "Knowledge base not found.";

async function kbId(ctx: Ctx): Promise<string | null> {
  const { id } = await ctx.params;
  return z.uuid().safeParse(id).success ? id : null;
}

/** PATCH { name?, description? } → rename / describe. */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const id = await kbId(ctx);
  if (!id) return jsonError(404, NOT_FOUND);
  const body = await parseBody(req, knowledgeBasePatchSchema);
  if (!body.ok) return body.response;
  try {
    const kb = await updateKnowledgeBase(getDb(), auth.user.id, id, body.data);
    if (!kb) return jsonError(404, NOT_FOUND);
    return NextResponse.json({ knowledgeBase: { id: kb.id, name: kb.name, description: kb.description } });
  } catch (err) {
    return serverError(err, "api/knowledge-bases/[id]");
  }
}

/** DELETE → the knowledge base AND its documents (rows, chunks, files). */
export async function DELETE(req: NextRequest, ctx: Ctx) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const id = await kbId(ctx);
  if (!id) return jsonError(404, NOT_FOUND);
  try {
    const removed = await deleteKnowledgeBase(getDb(), auth.user.id, id);
    if (!removed) return jsonError(404, NOT_FOUND);
    const store = getFileStore();
    await Promise.all(
      removed.map((docId) =>
        store.remove(auth.user.id, docId).catch((err: unknown) => console.error("[api/knowledge-bases] file delete failed", err)),
      ),
    );
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return serverError(err, "api/knowledge-bases/[id]");
  }
}
