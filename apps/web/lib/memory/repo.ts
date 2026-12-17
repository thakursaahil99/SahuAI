import { and, asc, eq, isNull } from "drizzle-orm";
import { MAX_MEMORIES, MAX_MEMORY_CHARS, type MemoryItem } from "@sahu/shared";
import { userMemories, type UserMemory } from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";
import { maskSensitive } from "./extract";

/** Every query is scoped to `userId`: one user can never read or delete another's memories. */

export function toMemoryItem(m: UserMemory): MemoryItem {
  return { id: m.id, content: m.content, source: m.source === "auto" ? "auto" : "manual", createdAt: m.createdAt.toISOString() };
}

export async function listMemories(db: Db, userId: string): Promise<UserMemory[]> {
  return db
    .select()
    .from(userMemories)
    .where(eq(userMemories.userId, userId))
    .orderBy(asc(userMemories.createdAt))
    .limit(MAX_MEMORIES);
}

export type AddMemoryResult =
  | { status: "added"; memory: UserMemory }
  | { status: "duplicate"; memory: UserMemory }
  | { status: "full" }
  | { status: "empty" };

/** Masks sensitive data, skips exact duplicates, and enforces the per-user cap. */
export async function addMemory(
  db: Db,
  userId: string,
  rawContent: string,
  opts: { source?: "manual" | "auto"; embedding?: number[] } = {},
): Promise<AddMemoryResult> {
  const content = maskSensitive(rawContent.trim()).slice(0, MAX_MEMORY_CHARS);
  if (!content.replace(/\[(?:hidden|number hidden|ID hidden)\]/g, "").trim()) return { status: "empty" };

  const existing = await listMemories(db, userId);
  const dup = existing.find((m) => m.content.toLowerCase() === content.toLowerCase());
  if (dup) return { status: "duplicate", memory: dup };
  if (existing.length >= MAX_MEMORIES) return { status: "full" };

  const [memory] = await db
    .insert(userMemories)
    .values({ userId, content, source: opts.source ?? "manual", embedding: opts.embedding ?? null })
    .returning();
  return { status: "added", memory: memory! };
}

export async function deleteMemory(db: Db, userId: string, id: string): Promise<boolean> {
  const rows = await db
    .delete(userMemories)
    .where(and(eq(userMemories.id, id), eq(userMemories.userId, userId)))
    .returning({ id: userMemories.id });
  return rows.length > 0;
}

export async function clearMemories(db: Db, userId: string): Promise<number> {
  const rows = await db.delete(userMemories).where(eq(userMemories.userId, userId)).returning({ id: userMemories.id });
  return rows.length;
}

/** Edit one fact (Settings). The embedding is cleared and re-made on next use. */
export async function updateMemory(db: Db, userId: string, id: string, rawContent: string): Promise<UserMemory | null | "empty"> {
  const content = maskSensitive(rawContent.trim()).slice(0, MAX_MEMORY_CHARS);
  if (!content.replace(/\[(?:hidden|number hidden|ID hidden)\]/g, "").trim()) return "empty";
  const [row] = await db
    .update(userMemories)
    .set({ content, embedding: null })
    .where(and(eq(userMemories.id, id), eq(userMemories.userId, userId)))
    .returning();
  return row ?? null;
}

/** Stores embeddings for facts that don't have one yet (new, edited, or saved before Phase 16). */
export async function setMemoryEmbedding(db: Db, userId: string, id: string, embedding: number[]): Promise<void> {
  await db
    .update(userMemories)
    .set({ embedding })
    .where(and(eq(userMemories.id, id), eq(userMemories.userId, userId), isNull(userMemories.embedding)));
}
