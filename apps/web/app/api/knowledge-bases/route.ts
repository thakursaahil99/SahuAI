import { NextResponse, type NextRequest } from "next/server";
import { knowledgeBaseSchema } from "@sahu/shared";
import { getDb } from "@/lib/db/client";
import { jsonError, parseBody, rejectCrossSite, requireUser, serverError } from "@/lib/http/api";
import { createKnowledgeBase, listKnowledgeBases } from "@/lib/rag/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_KNOWLEDGE_BASES = 50;

/** GET → the user's knowledge bases with document counts. */
export async function GET(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  try {
    const knowledgeBases = await listKnowledgeBases(getDb(), auth.user.id);
    return NextResponse.json({ knowledgeBases }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return serverError(err, "api/knowledge-bases");
  }
}

/** POST { name, description? } → 201 { knowledgeBase } */
export async function POST(req: NextRequest) {
  const blocked = rejectCrossSite(req);
  if (blocked) return blocked;
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  const body = await parseBody(req, knowledgeBaseSchema);
  if (!body.ok) return body.response;
  try {
    const db = getDb();
    if ((await listKnowledgeBases(db, auth.user.id)).length >= MAX_KNOWLEDGE_BASES) {
      return jsonError(409, `You can create up to ${MAX_KNOWLEDGE_BASES} knowledge bases.`);
    }
    const kb = await createKnowledgeBase(db, auth.user.id, body.data);
    return NextResponse.json(
      { knowledgeBase: { id: kb.id, name: kb.name, description: kb.description, documents: 0, createdAt: kb.createdAt.toISOString() } },
      { status: 201 },
    );
  } catch (err) {
    return serverError(err, "api/knowledge-bases");
  }
}
