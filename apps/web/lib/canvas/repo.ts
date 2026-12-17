import { and, desc, eq, max } from "drizzle-orm";
import { canvases, canvasVersions, conversations, type Canvas, type CanvasVersion } from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";

export const CANVAS_KINDS = ["doc", "code", "html"] as const;
export type CanvasKind = (typeof CANVAS_KINDS)[number];
export const MAX_CANVAS_CHARS = 60_000;
export const MAX_CANVAS_VERSIONS = 100;

export interface CanvasVersionDto {
  n: number;
  content: string;
  author: "user" | "ai";
  note: string | null;
  createdAt: string;
}

export interface CanvasDto {
  id: string;
  title: string;
  kind: CanvasKind;
  language: string | null;
  conversationId: string | null;
  updatedAt: string;
  versions: CanvasVersionDto[];
}

export function toCanvasDto(c: Canvas, versions: CanvasVersion[]): CanvasDto {
  return {
    id: c.id,
    title: c.title,
    kind: (CANVAS_KINDS as readonly string[]).includes(c.kind) ? (c.kind as CanvasKind) : "doc",
    language: c.language,
    conversationId: c.conversationId,
    updatedAt: c.updatedAt.toISOString(),
    versions: versions
      .sort((a, b) => a.n - b.n)
      .map((v) => ({ n: v.n, content: v.content, author: v.author === "ai" ? "ai" : "user", note: v.note, createdAt: v.createdAt.toISOString() })),
  };
}

/** Guesses the kind from content: a full HTML page → "html", fenced/indented code → "code", else "doc". */
export function guessKind(content: string, language?: string | null): CanvasKind {
  const lang = language?.toLowerCase();
  if (lang === "html" || /^\s*(<!doctype html|<html[\s>])/i.test(content)) return "html";
  if (lang && lang !== "markdown" && lang !== "md" && lang !== "text") return "code";
  return "doc";
}

export async function getCanvas(db: Db, userId: string, id: string): Promise<{ canvas: Canvas; versions: CanvasVersion[] } | null> {
  const [canvas] = await db.select().from(canvases).where(and(eq(canvases.id, id), eq(canvases.userId, userId)));
  if (!canvas) return null;
  const versions = await db.select().from(canvasVersions).where(eq(canvasVersions.canvasId, id));
  return { canvas, versions };
}

export async function listCanvases(db: Db, userId: string): Promise<Canvas[]> {
  return db.select().from(canvases).where(eq(canvases.userId, userId)).orderBy(desc(canvases.updatedAt)).limit(100);
}

export async function createCanvas(
  db: Db,
  userId: string,
  input: { title: string; kind: CanvasKind; language?: string | null; content: string; conversationId?: string | null },
): Promise<Canvas> {
  // Only link a chat the user owns.
  let conversationId: string | null = null;
  if (input.conversationId) {
    const [c] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(and(eq(conversations.id, input.conversationId), eq(conversations.userId, userId)));
    conversationId = c?.id ?? null;
  }
  return db.transaction(async (tx) => {
    const [canvas] = await tx
      .insert(canvases)
      .values({ userId, title: input.title, kind: input.kind, language: input.language ?? null, conversationId })
      .returning();
    await tx.insert(canvasVersions).values({ canvasId: canvas!.id, n: 1, content: input.content, author: "user", note: "Started" });
    return canvas!;
  });
}

/** Adds a version (owner checked by the caller via getCanvas). Skips it when nothing changed. */
export async function addCanvasVersion(
  db: Db,
  canvasId: string,
  input: { content: string; author: "user" | "ai"; note?: string | null },
): Promise<CanvasVersion | null> {
  return db.transaction(async (tx) => {
    const [last] = await tx.select().from(canvasVersions).where(eq(canvasVersions.canvasId, canvasId)).orderBy(desc(canvasVersions.n)).limit(1);
    if (last && last.content === input.content) return null;
    const [{ top } = { top: 0 }] = await tx.select({ top: max(canvasVersions.n) }).from(canvasVersions).where(eq(canvasVersions.canvasId, canvasId));
    const [row] = await tx
      .insert(canvasVersions)
      .values({ canvasId, n: (top ?? 0) + 1, content: input.content, author: input.author, note: input.note ?? null })
      .returning();
    await tx.update(canvases).set({ updatedAt: new Date() }).where(eq(canvases.id, canvasId));
    return row!;
  });
}

export async function renameCanvas(db: Db, userId: string, id: string, title: string): Promise<boolean> {
  const rows = await db.update(canvases).set({ title }).where(and(eq(canvases.id, id), eq(canvases.userId, userId))).returning({ id: canvases.id });
  return rows.length > 0;
}

export async function deleteCanvas(db: Db, userId: string, id: string): Promise<boolean> {
  const rows = await db.delete(canvases).where(and(eq(canvases.id, id), eq(canvases.userId, userId))).returning({ id: canvases.id });
  return rows.length > 0;
}
