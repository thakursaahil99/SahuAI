import { createHash, randomBytes } from "node:crypto";
import { and, count, desc, eq } from "drizzle-orm";
import { apiTokens, users, type ApiToken, type User } from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";

export const MAX_TOKENS_PER_USER = 10;

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

/** Makes a token; the plain value is returned once and never stored. */
export async function createApiToken(db: Db, userId: string, name: string): Promise<{ token: string; row: ApiToken } | "full"> {
  const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(apiTokens).where(eq(apiTokens.userId, userId));
  if (n >= MAX_TOKENS_PER_USER) return "full";
  const token = `sahu_${randomBytes(32).toString("base64url")}`;
  const [row] = await db.insert(apiTokens).values({ userId, name, tokenHash: hash(token), prefix: token.slice(0, 9) }).returning();
  return { token, row: row! };
}

export async function listApiTokens(db: Db, userId: string): Promise<ApiToken[]> {
  return db.select().from(apiTokens).where(eq(apiTokens.userId, userId)).orderBy(desc(apiTokens.createdAt));
}

export async function revokeApiToken(db: Db, userId: string, id: string): Promise<boolean> {
  const rows = await db.delete(apiTokens).where(and(eq(apiTokens.id, id), eq(apiTokens.userId, userId))).returning({ id: apiTokens.id });
  return rows.length > 0;
}

/** Bearer token → its user (null if unknown). Updates "last used" at most once a minute. */
export async function userForToken(db: Db, token: string): Promise<User | null> {
  if (!/^sahu_[A-Za-z0-9_-]{40,60}$/.test(token)) return null;
  const [row] = await db
    .select({ token: apiTokens, user: users })
    .from(apiTokens)
    .innerJoin(users, eq(users.id, apiTokens.userId))
    .where(eq(apiTokens.tokenHash, hash(token)));
  if (!row) return null;
  if (!row.token.lastUsedAt || Date.now() - row.token.lastUsedAt.getTime() > 60_000) {
    void db.update(apiTokens).set({ lastUsedAt: new Date() }).where(eq(apiTokens.id, row.token.id)).catch(() => undefined);
  }
  return row.user;
}

export function toTokenDto(t: ApiToken) {
  return { id: t.id, name: t.name, prefix: t.prefix, lastUsedAt: t.lastUsedAt?.toISOString() ?? null, createdAt: t.createdAt.toISOString() };
}
