import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { documentPatchSchema } from "@sahu/shared";
import { getDb } from "@/lib/db/client";
import { jsonError, parseBody, rejectCrossSite, requireUser, serverError } from "@/lib/http/api";
import { getFileStore } from "@/lib/rag";
import { deleteDocument, getDocument, setDocumentKnowledgeBase, toDocumentInfo } from "@/lib/rag/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const NOT_FOUND = "Document not found.";

async function documentId(ctx: Ctx): Promise<string | null> {
  const { id } = await ctx.params;
  return z.uuid().safeParse(id).success ? id : null;
}

/** GET → one document (the UI polls this while status = processing). */
export async function GET(req: NextRequest, ctx: Ctx) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const id = await documentId(ctx);
  if (!id) return jsonError(404, NOT_FOUND);
  try {
    const doc = await getDocument(getDb(), auth.user.id, id);
    if (!doc) return jsonError(404, NOT_FOUND);
    return NextResponse.json({ document: toDocumentInfo(doc) }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return serverError(err, "api/documents/[id]");
  }
}

/** PATCH { knowledgeBaseId } → move into / out of a knowledge base. */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const id = await documentId(ctx);
  if (!id) return jsonError(404, NOT_FOUND);
  const body = await parseBody(req, documentPatchSchema);
  if (!body.ok) return body.response;
  try {
    const doc = await setDocumentKnowledgeBase(getDb(), auth.user.id, id, body.data.knowledgeBaseId);
    if (!doc) return jsonError(404, NOT_FOUND);
    return NextResponse.json({ document: toDocumentInfo(doc) });
  } catch (err) {
    return serverError(err, "api/documents/[id]");
  }
}

/** DELETE → removes the row, its chunks (cascade) and the stored file. */
export async function DELETE(req: NextRequest, ctx: Ctx) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const id = await documentId(ctx);
  if (!id) return jsonError(404, NOT_FOUND);
  try {
    const doc = await deleteDocument(getDb(), auth.user.id, id);
    if (!doc) return jsonError(404, NOT_FOUND);
    await getFileStore()
      .remove(auth.user.id, doc.id)
      .catch((err: unknown) => console.error("[api/documents] file delete failed", err));
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return serverError(err, "api/documents/[id]");
  }
}
