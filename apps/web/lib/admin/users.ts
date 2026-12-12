import { randomInt } from "node:crypto";
import { count, desc, eq, isNull, sql } from "drizzle-orm";
import type { AdminUserRow, UserRole } from "@sahu/shared";
import { hashPassword } from "@/lib/auth/password";
import { revokeAllSessions } from "@/lib/auth/service";
import { conversations, usageDaily, users } from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";

/** User management for admins (build prompt §4.6–4.7). */

export async function listUsers(db: Db): Promise<AdminUserRow[]> {
  const usage = db
    .select({
      userId: usageDaily.userId,
      messages: sql<string>`sum(${usageDaily.messages})`.as("messages"),
      lastActive: sql<string | null>`max(${usageDaily.date}) filter (where ${usageDaily.messages} > 0)`.as("last_active"),
    })
    .from(usageDaily)
    .groupBy(usageDaily.userId)
    .as("usage");
  const convs = db
    .select({ userId: conversations.userId, n: count().as("n") })
    .from(conversations)
    .where(isNull(conversations.deletedAt))
    .groupBy(conversations.userId)
    .as("convs");

  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      createdAt: users.createdAt,
      settings: users.settings,
      messages: usage.messages,
      lastActive: usage.lastActive,
      conversations: convs.n,
    })
    .from(users)
    .leftJoin(usage, eq(usage.userId, users.id))
    .leftJoin(convs, eq(convs.userId, users.id))
    .orderBy(desc(users.createdAt));

  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    name: r.name,
    role: r.role,
    createdAt: r.createdAt.toISOString(),
    conversations: Number(r.conversations ?? 0),
    messages: Number(r.messages ?? 0),
    lastActive: r.lastActive ? String(r.lastActive) : null,
    trainingConsent: r.settings?.trainingConsent === true,
  }));
}

export type SetRoleResult = "ok" | "not_found" | "last_admin";

/** Promote / demote. Refuses to remove the last admin, so the server always has one. */
export async function setUserRole(db: Db, userId: string, role: UserRole): Promise<SetRoleResult> {
  const [target] = await db.select({ role: users.role }).from(users).where(eq(users.id, userId)).limit(1);
  if (!target) return "not_found";
  if (target.role === role) return "ok";
  if (target.role === "admin" && role === "user") {
    const [admins] = await db.select({ n: count() }).from(users).where(eq(users.role, "admin"));
    if ((admins?.n ?? 0) <= 1) return "last_admin";
  }
  await db.update(users).set({ role }).where(eq(users.id, userId));
  return "ok";
}

/** Readable temporary password, no look-alike characters (0/O, 1/l/I). */
export function generateTempPassword(length = 14): string {
  const alphabet = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < length; i++) out += alphabet[randomInt(alphabet.length)];
  return `${out.slice(0, 7)}-${out.slice(7)}`;
}

/**
 * Admin-assisted password reset (§4.6: no email API allowed). Sets a fresh
 * temporary password, logs the user out everywhere, and returns the password
 * once so the admin can hand it over. It is never stored in plain text.
 */
export async function resetUserPassword(db: Db, userId: string): Promise<string | null> {
  const [target] = await db.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1);
  if (!target) return null;
  const password = generateTempPassword();
  await db.update(users).set({ passwordHash: await hashPassword(password) }).where(eq(users.id, userId));
  await revokeAllSessions(db, userId);
  return password;
}
