import { randomInt } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import type { InviteRow } from "@sahu/shared";
import { alias } from "drizzle-orm/pg-core";
import { invites, users } from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";

/** Invite codes for SIGNUP_MODE=invite (build prompt §4.7). Each code works once. */

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I

export function generateInviteCode(): string {
  const part = () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  return `SAHU-${part()}-${part()}`;
}

export async function createInvites(
  db: Db,
  adminId: string,
  opts: { count: number; expiresInDays: number | null; now?: Date },
): Promise<string[]> {
  const now = opts.now ?? new Date();
  const expiresAt = opts.expiresInDays === null ? null : new Date(now.getTime() + opts.expiresInDays * 86_400_000);
  const codes = Array.from({ length: opts.count }, generateInviteCode);
  await db.insert(invites).values(codes.map((code) => ({ code, createdBy: adminId, expiresAt })));
  return codes;
}

export async function listInvites(db: Db, now: Date = new Date()): Promise<InviteRow[]> {
  const usedBy = alias(users, "used_by_user");
  const rows = await db
    .select({ code: invites.code, createdAt: invites.createdAt, expiresAt: invites.expiresAt, usedByEmail: usedBy.email, usedBy: invites.usedBy })
    .from(invites)
    .leftJoin(usedBy, eq(usedBy.id, invites.usedBy))
    .orderBy(desc(invites.createdAt))
    .limit(200);

  return rows.map((r) => ({
    code: r.code,
    createdAt: r.createdAt.toISOString(),
    expiresAt: r.expiresAt?.toISOString() ?? null,
    usedByEmail: r.usedByEmail ?? null,
    status: r.usedBy ? "used" : r.expiresAt && r.expiresAt <= now ? "expired" : "active",
  }));
}

/** Deletes an unused code. Used codes are kept as a record of who joined with which code. */
export async function deleteInvite(db: Db, code: string): Promise<boolean> {
  const rows = await db
    .delete(invites)
    .where(and(eq(invites.code, code), isNull(invites.usedBy)))
    .returning({ code: invites.code });
  return rows.length > 0;
}
