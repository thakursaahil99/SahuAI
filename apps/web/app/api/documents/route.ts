import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { MAX_UPLOAD_BYTES, documentListSchema } from "@sahu/shared";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { jsonError, rejectCrossSite, requireUser, serverError, validate } from "@/lib/http/api";
import { getFileStore, getIngestQueue, getUploadLimiter } from "@/lib/rag";
import { DocumentRejectedError, cleanFilename, detectKind } from "@/lib/rag/parse";
import {
  countDocuments,
  createDocument,
  deleteDocument,
  getKnowledgeBase,
  listDocuments,
  ownsConversation,
  toDocumentInfo,
} from "@/lib/rag/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET ?conversationId=…|knowledgeBaseId=… → the user's documents (newest first). */
export async function GET(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const q = validate(documentListSchema, Object.fromEntries(req.nextUrl.searchParams));
  if (!q.ok) return q.response;
  try {
    getIngestQueue(); // first call after a restart re-queues half-processed documents
    const docs = await listDocuments(getDb(), auth.user.id, q.data);
    return NextResponse.json({ documents: docs.map(toDocumentInfo) }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return serverError(err, "api/documents");
  }
}

const uuidOrEmpty = z.union([z.uuid(), z.literal("")]).optional();

/**
 * POST multipart/form-data { file, conversationId?, knowledgeBaseId? } → 202 { document }
 * The file is checked (size, type by name AND magic bytes), stored outside the web root,
 * and processed in the background; poll GET /api/documents/:id for status.
 */
export async function POST(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const user = auth.user;
  const env = getEnv();

  // Refuse obviously-too-big bodies before reading them (multipart adds a little overhead).
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > MAX_UPLOAD_BYTES + 64 * 1024) return jsonError(413, "File is larger than 20 MB.");

  const limiter = getUploadLimiter();
  const limit = limiter.check(user.id);
  if (!limit.ok) {
    return jsonError(429, `Too many uploads — try again in ${Math.ceil(limit.retryAfterSec / 60)} minute(s).`, {
      "Retry-After": String(limit.retryAfterSec),
    });
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return jsonError(400, "The upload didn't come through — please try again.");
  }
  const file = form.get("file");
  if (!(file instanceof File)) return jsonError(400, "Please choose a file.");
  if (file.size > MAX_UPLOAD_BYTES) return jsonError(413, "File is larger than 20 MB.");

  const ids = validate(
    z.object({ conversationId: uuidOrEmpty, knowledgeBaseId: uuidOrEmpty }),
    { conversationId: form.get("conversationId") ?? undefined, knowledgeBaseId: form.get("knowledgeBaseId") ?? undefined },
  );
  if (!ids.ok) return ids.response;
  const conversationId = ids.data.conversationId || null;
  const knowledgeBaseId = ids.data.knowledgeBaseId || null;

  const filename = cleanFilename(file.name);
  const bytes = new Uint8Array(await file.arrayBuffer());
  let mime: string;
  try {
    ({ mime } = detectKind(filename, bytes));
  } catch (err) {
    if (err instanceof DocumentRejectedError) return jsonError(415, err.message);
    throw err;
  }

  try {
    const db = getDb();
    if (conversationId && !(await ownsConversation(db, user.id, conversationId))) return jsonError(404, "Chat not found.");
    if (knowledgeBaseId && !(await getKnowledgeBase(db, user.id, knowledgeBaseId))) return jsonError(404, "Knowledge base not found.");
    if ((await countDocuments(db, user.id)) >= env.DOCS_MAX_PER_USER) {
      return jsonError(409, `You can keep up to ${env.DOCS_MAX_PER_USER} documents — delete some old ones first.`);
    }

    const doc = await createDocument(db, { userId: user.id, filename, mime, size: bytes.length, conversationId, knowledgeBaseId });
    try {
      await getFileStore().save(user.id, doc.id, bytes);
    } catch (err) {
      await deleteDocument(db, user.id, doc.id);
      throw err;
    }
    limiter.hit(user.id);
    getIngestQueue().enqueue({ id: doc.id, userId: user.id, filename });
    return NextResponse.json({ document: toDocumentInfo(doc) }, { status: 202 });
  } catch (err) {
    return serverError(err, "api/documents");
  }
}
