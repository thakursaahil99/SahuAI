import { and, asc, cosineDistance, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { DocumentInfo, KnowledgeBaseInfo } from "@sahu/shared";
import { chunks, conversations, documents, knowledgeBases, type DbDocument } from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";
import type { Chunk } from "./chunk";

/**
 * Documents, chunks and knowledge bases. EVERY query that can return user data
 * is scoped by `userId` (§12): a wrong or guessed id just finds nothing.
 */

export function toDocumentInfo(d: DbDocument): DocumentInfo {
  return {
    id: d.id,
    filename: d.filename,
    mime: d.mime,
    size: d.size,
    status: d.status,
    error: d.error,
    pages: d.pages,
    chunks: d.chunkCount,
    conversationId: d.conversationId,
    knowledgeBaseId: d.knowledgeBaseId,
    createdAt: d.createdAt.toISOString(),
  };
}

// ───────────────────────── documents ─────────────────────────

export async function countDocuments(db: Db, userId: string): Promise<number> {
  const [row] = await db.select({ n: count() }).from(documents).where(eq(documents.userId, userId));
  return row?.n ?? 0;
}

export async function createDocument(
  db: Db,
  input: { userId: string; filename: string; mime: string; size: number; conversationId?: string | null; knowledgeBaseId?: string | null },
): Promise<DbDocument> {
  const [row] = await db
    .insert(documents)
    .values({
      userId: input.userId,
      filename: input.filename,
      mime: input.mime,
      size: input.size,
      conversationId: input.conversationId ?? null,
      knowledgeBaseId: input.knowledgeBaseId ?? null,
    })
    .returning();
  return row!;
}

export async function getDocument(db: Db, userId: string, id: string): Promise<DbDocument | null> {
  const [row] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.id, id), eq(documents.userId, userId)))
    .limit(1);
  return row ?? null;
}

export async function listDocuments(
  db: Db,
  userId: string,
  filter: { conversationId?: string; knowledgeBaseId?: string } = {},
): Promise<DbDocument[]> {
  const where = [eq(documents.userId, userId)];
  if (filter.conversationId) where.push(eq(documents.conversationId, filter.conversationId));
  if (filter.knowledgeBaseId) where.push(eq(documents.knowledgeBaseId, filter.knowledgeBaseId));
  return db
    .select()
    .from(documents)
    .where(and(...where))
    .orderBy(desc(documents.createdAt))
    .limit(500);
}

/** Deletes the row (chunks cascade). Returns the deleted row so the caller can remove the file. */
export async function deleteDocument(db: Db, userId: string, id: string): Promise<DbDocument | null> {
  const [row] = await db
    .delete(documents)
    .where(and(eq(documents.id, id), eq(documents.userId, userId)))
    .returning();
  return row ?? null;
}

/** Moves a document into a knowledge base (both must be the user's) or out of it (null). */
export async function setDocumentKnowledgeBase(
  db: Db,
  userId: string,
  id: string,
  knowledgeBaseId: string | null,
): Promise<DbDocument | null> {
  if (knowledgeBaseId && !(await getKnowledgeBase(db, userId, knowledgeBaseId))) return null;
  const [row] = await db
    .update(documents)
    .set({ knowledgeBaseId })
    .where(and(eq(documents.id, id), eq(documents.userId, userId)))
    .returning();
  return row ?? null;
}

/**
 * Links loose documents (uploaded in a brand-new chat before it had an id) to
 * the conversation. Only the user's own, still-unattached, non-KB documents.
 */
export async function attachDocumentsToConversation(
  db: Db,
  userId: string,
  conversationId: string,
  documentIds: string[],
): Promise<void> {
  if (!documentIds.length) return;
  await db
    .update(documents)
    .set({ conversationId })
    .where(
      and(
        eq(documents.userId, userId),
        inArray(documents.id, documentIds),
        isNull(documents.conversationId),
        isNull(documents.knowledgeBaseId),
      ),
    );
}

export interface TurnDocuments {
  ready: { id: string; filename: string }[];
  /** Selected but not usable yet (still processing / failed) — the UI already shows why. */
  notReady: { id: string; filename: string; status: DbDocument["status"] }[];
}

/**
 * The documents one chat turn may read: explicitly picked ones, everything
 * attached to this conversation, and everything in the picked knowledge bases —
 * all filtered to the user's own rows.
 */
export async function documentsForTurn(
  db: Db,
  userId: string,
  sel: { conversationId: string | null; documentIds: string[]; knowledgeBaseIds: string[] },
): Promise<TurnDocuments> {
  const anyOf = [];
  if (sel.documentIds.length) anyOf.push(inArray(documents.id, sel.documentIds));
  if (sel.conversationId) anyOf.push(eq(documents.conversationId, sel.conversationId));
  if (sel.knowledgeBaseIds.length) anyOf.push(inArray(documents.knowledgeBaseId, sel.knowledgeBaseIds));
  if (!anyOf.length) return { ready: [], notReady: [] };

  const rows = await db
    .select({ id: documents.id, filename: documents.filename, status: documents.status })
    .from(documents)
    .where(and(eq(documents.userId, userId), sql`(${sql.join(anyOf, sql` OR `)})`))
    .limit(200);
  return {
    ready: rows.filter((r) => r.status === "ready").map(({ id, filename }) => ({ id, filename })),
    notReady: rows.filter((r) => r.status !== "ready"),
  };
}

/** Documents left "processing" (e.g. the server restarted mid-way). Not user-scoped: server-side recovery only. */
export async function listProcessingDocuments(db: Db): Promise<{ id: string; userId: string; filename: string }[]> {
  return db
    .select({ id: documents.id, userId: documents.userId, filename: documents.filename })
    .from(documents)
    .where(eq(documents.status, "processing"))
    .orderBy(asc(documents.createdAt))
    .limit(1000);
}

// ───────────────────────── ingest results ─────────────────────────

export interface EmbeddedChunk extends Chunk {
  embedding: number[];
}

/** Replaces a document's chunks and marks it ready, atomically. */
export async function saveChunks(
  db: Db,
  doc: { id: string; userId: string },
  rows: EmbeddedChunk[],
  pages: number | null,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    // Still there and still the user's? (It may have been deleted while we embedded.)
    const [current] = await tx
      .select({ id: documents.id })
      .from(documents)
      .where(and(eq(documents.id, doc.id), eq(documents.userId, doc.userId)))
      .for("update");
    if (!current) return false;
    await tx.delete(chunks).where(eq(chunks.documentId, doc.id));
    for (let i = 0; i < rows.length; i += 100) {
      await tx.insert(chunks).values(
        rows.slice(i, i + 100).map((c) => ({
          documentId: doc.id,
          userId: doc.userId,
          idx: c.idx,
          content: c.content,
          page: c.page,
          heading: c.heading,
          embedding: c.embedding,
        })),
      );
    }
    await tx
      .update(documents)
      .set({ status: "ready", error: null, pages, chunkCount: rows.length })
      .where(eq(documents.id, doc.id));
    return true;
  });
}

export async function markDocumentFailed(db: Db, doc: { id: string; userId: string }, error: string): Promise<void> {
  await db
    .update(documents)
    .set({ status: "failed", error: error.slice(0, 500) })
    .where(and(eq(documents.id, doc.id), eq(documents.userId, doc.userId)));
}

// ───────────────────────── retrieval ─────────────────────────

export interface RetrievedChunk {
  id: string;
  documentId: string;
  filename: string;
  content: string;
  page: number | null;
  heading: string | null;
  idx: number;
}

const chunkFields = {
  id: chunks.id,
  documentId: chunks.documentId,
  filename: documents.filename,
  content: chunks.content,
  page: chunks.page,
  heading: chunks.heading,
  idx: chunks.idx,
};

/** Base filter for every retrieval query: own chunks, of the allowed, ready documents. */
const scope = (userId: string, documentIds: string[]) =>
  and(eq(chunks.userId, userId), eq(documents.userId, userId), inArray(chunks.documentId, documentIds), eq(documents.status, "ready"));

export async function vectorSearch(
  db: Db,
  userId: string,
  documentIds: string[],
  embedding: number[],
  limit: number,
): Promise<RetrievedChunk[]> {
  if (!documentIds.length) return [];
  const distance = cosineDistance(chunks.embedding, embedding);
  return db
    .select(chunkFields)
    .from(chunks)
    .innerJoin(documents, eq(documents.id, chunks.documentId))
    .where(scope(userId, documentIds))
    .orderBy(distance)
    .limit(limit);
}

/** Keyword search with Postgres full text ('simple' config, OR of the query's words). */
export async function keywordSearch(
  db: Db,
  userId: string,
  documentIds: string[],
  terms: string[],
  limit: number,
): Promise<RetrievedChunk[]> {
  if (!documentIds.length || !terms.length) return [];
  // terms are already reduced to letters/digits, so this string is safe for to_tsquery.
  const query = sql`to_tsquery('simple', ${terms.join(" | ")})`;
  return db
    .select(chunkFields)
    .from(chunks)
    .innerJoin(documents, eq(documents.id, chunks.documentId))
    .where(and(scope(userId, documentIds), sql`${chunks.tsv} @@ ${query}`))
    .orderBy(desc(sql`ts_rank_cd(${chunks.tsv}, ${query})`))
    .limit(limit);
}

/** Chunks of specific pages ("page 3 pe kya hai?"), in reading order. */
export async function pageChunks(
  db: Db,
  userId: string,
  documentIds: string[],
  pages: number[],
  limit: number,
): Promise<RetrievedChunk[]> {
  if (!documentIds.length || !pages.length) return [];
  return db
    .select(chunkFields)
    .from(chunks)
    .innerJoin(documents, eq(documents.id, chunks.documentId))
    .where(and(scope(userId, documentIds), inArray(chunks.page, pages)))
    .orderBy(asc(chunks.page), asc(chunks.idx))
    .limit(limit);
}

// ───────────────────────── knowledge bases ─────────────────────────

export async function listKnowledgeBases(db: Db, userId: string): Promise<KnowledgeBaseInfo[]> {
  const rows = await db
    .select({
      id: knowledgeBases.id,
      name: knowledgeBases.name,
      description: knowledgeBases.description,
      createdAt: knowledgeBases.createdAt,
      // Fully qualified on purpose: drizzle renders bare column names inside a raw subquery.
      documents: sql<number>`(select count(*)::int from "documents" d where d."knowledge_base_id" = "knowledge_bases"."id")`,
    })
    .from(knowledgeBases)
    .where(eq(knowledgeBases.userId, userId))
    .orderBy(asc(knowledgeBases.name));
  return rows.map((r) => ({ ...r, documents: Number(r.documents), createdAt: r.createdAt.toISOString() }));
}

export async function getKnowledgeBase(db: Db, userId: string, id: string) {
  const [row] = await db
    .select()
    .from(knowledgeBases)
    .where(and(eq(knowledgeBases.id, id), eq(knowledgeBases.userId, userId)))
    .limit(1);
  return row ?? null;
}

export async function createKnowledgeBase(db: Db, userId: string, input: { name: string; description: string | null }) {
  const [row] = await db.insert(knowledgeBases).values({ userId, ...input }).returning();
  return row!;
}

export async function updateKnowledgeBase(
  db: Db,
  userId: string,
  id: string,
  patch: { name?: string; description?: string | null },
) {
  const [row] = await db
    .update(knowledgeBases)
    .set(patch)
    .where(and(eq(knowledgeBases.id, id), eq(knowledgeBases.userId, userId)))
    .returning();
  return row ?? null;
}

/** Deletes the KB and its documents (rows cascade). Returns the deleted document ids for file cleanup. */
export async function deleteKnowledgeBase(db: Db, userId: string, id: string): Promise<string[] | null> {
  return db.transaction(async (tx) => {
    const docs = await tx
      .select({ id: documents.id })
      .from(documents)
      .where(and(eq(documents.knowledgeBaseId, id), eq(documents.userId, userId)));
    const [kb] = await tx
      .delete(knowledgeBases)
      .where(and(eq(knowledgeBases.id, id), eq(knowledgeBases.userId, userId)))
      .returning({ id: knowledgeBases.id });
    return kb ? docs.map((d) => d.id) : null;
  });
}

/** True if the conversation exists and belongs to the user (for uploads into a chat). */
export async function ownsConversation(db: Db, userId: string, conversationId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: conversations.id })
    .from(conversations)
    .where(and(eq(conversations.id, conversationId), eq(conversations.userId, userId), isNull(conversations.deletedAt)))
    .limit(1);
  return Boolean(row);
}
