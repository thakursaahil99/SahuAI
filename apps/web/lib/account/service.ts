import { asc, eq, inArray } from "drizzle-orm";
import { DEFAULT_SETTINGS, type AccountSettings, type UpdateAccountInput } from "@sahu/shared";
import { verifyPassword } from "@/lib/auth/password";
import { conversations, messages, usageDaily, userMemories, users, type User } from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";

/** Stored settings are partial jsonb; fill in defaults for the UI. */
export function resolveSettings(stored: User["settings"] | null | undefined): AccountSettings {
  return {
    theme: stored?.theme ?? DEFAULT_SETTINGS.theme,
    searchMode: stored?.searchMode ?? DEFAULT_SETTINGS.searchMode,
    memory: stored?.memory ?? DEFAULT_SETTINGS.memory,
    trainingConsent: stored?.trainingConsent ?? DEFAULT_SETTINGS.trainingConsent,
    autoMemory: stored?.autoMemory ?? DEFAULT_SETTINGS.autoMemory,
  };
}

/** Changes name and/or merges individual settings (other keys are kept). */
export async function updateAccount(db: Db, userId: string, input: UpdateAccountInput): Promise<User | null> {
  const [current] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!current) return null;
  const [updated] = await db
    .update(users)
    .set({
      ...(input.name !== undefined && { name: input.name }),
      ...(input.settings && { settings: { ...current.settings, ...input.settings } }),
    })
    .where(eq(users.id, userId))
    .returning();
  return updated ?? null;
}

/**
 * "Export all my data" (§4.6): everything we store about the user, as JSON.
 * Password hash and session tokens are deliberately left out.
 */
export async function exportAccount(db: Db, userId: string) {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) return null;

  const convs = await db.select().from(conversations).where(eq(conversations.userId, userId)).orderBy(asc(conversations.createdAt));
  const msgs = convs.length
    ? await db
        .select()
        .from(messages)
        .where(
          inArray(
            messages.conversationId,
            convs.map((c) => c.id),
          ),
        )
        .orderBy(asc(messages.createdAt))
    : [];
  const memories = await db.select().from(userMemories).where(eq(userMemories.userId, userId)).orderBy(asc(userMemories.createdAt));
  const usage = await db.select().from(usageDaily).where(eq(usageDaily.userId, userId)).orderBy(asc(usageDaily.date));

  return {
    exportedAt: new Date().toISOString(),
    format: "sahu-ai-export-v1",
    account: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      createdAt: user.createdAt.toISOString(),
      settings: resolveSettings(user.settings),
    },
    conversations: convs.map((c) => ({
      id: c.id,
      title: c.title,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
      deletedAt: c.deletedAt?.toISOString() ?? null,
      messages: msgs
        .filter((m) => m.conversationId === c.id)
        .map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          sources: m.sources ?? [],
          feedback: m.feedback,
          createdAt: m.createdAt.toISOString(),
        })),
    })),
    memories: memories.map((m) => ({ id: m.id, content: m.content, source: m.source, createdAt: m.createdAt.toISOString() })),
    usageDaily: usage.map((u) => ({ date: u.date, messages: u.messages, tokens: u.tokens })),
  };
}

export type DeleteAccountResult = "deleted" | "wrong_password" | "not_found" | "last_admin";

/**
 * Deletes the account and (via ON DELETE CASCADE) all chats, messages,
 * memories, sessions and usage rows. Requires the current password. The last
 * admin can't delete themselves, so the server never ends up without an admin.
 */
export async function deleteAccount(db: Db, userId: string, password: string): Promise<DeleteAccountResult> {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) return "not_found";
  if (!(await verifyPassword(user.passwordHash, password))) return "wrong_password";
  if (user.role === "admin") {
    const admins = await db.select({ id: users.id }).from(users).where(eq(users.role, "admin"));
    if (admins.length <= 1) return "last_admin";
  }
  await db.delete(users).where(eq(users.id, userId));
  return "deleted";
}
