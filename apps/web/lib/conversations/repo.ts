import { and, asc, desc, eq, exists, gt, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import type { AgentStep, ConversationListItem, Feedback, StoredMessage, DocSource } from "@sahu/shared";
import {
  conversations,
  messages,
  usageDaily,
  type Conversation,
  type DbMessage,
  type MessageSource,
} from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";

/**
 * All conversation/message data access. Every function takes `userId` and
 * scopes its query to it: a user can never read or change another user's
 * chats, even with a guessed UUID (§12, tested in repo.test.ts).
 */

// ───────────────────────── conversations ─────────────────────────

/** Escapes % and _ so user search text is matched literally by ILIKE. */
export function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export async function listConversations(
  db: Db,
  userId: string,
  opts: { q?: string; limit?: number } = {},
): Promise<ConversationListItem[]> {
  const owned = and(eq(conversations.userId, userId), isNull(conversations.deletedAt));
  const q = opts.q?.trim();
  const where = q
    ? and(
        owned,
        or(
          ilike(conversations.title, `%${escapeLike(q)}%`),
          exists(
            db
              .select({ one: sql`1` })
              .from(messages)
              .where(and(eq(messages.conversationId, conversations.id), ilike(messages.content, `%${escapeLike(q)}%`))),
          ),
        ),
      )
    : owned;

  const rows = await db
    .select({ id: conversations.id, title: conversations.title, updatedAt: conversations.updatedAt })
    .from(conversations)
    .where(where)
    .orderBy(desc(conversations.updatedAt))
    .limit(opts.limit ?? 100);

  return rows.map((r) => ({ id: r.id, title: r.title, updatedAt: r.updatedAt.toISOString() }));
}

export async function getConversation(db: Db, userId: string, id: string): Promise<Conversation | null> {
  const [row] = await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.id, id), eq(conversations.userId, userId), isNull(conversations.deletedAt)))
    .limit(1);
  return row ?? null;
}

export async function createConversation(
  db: Db,
  userId: string,
  input: { title: string; model: string; agentId?: string | null },
): Promise<Conversation> {
  const [row] = await db
    .insert(conversations)
    .values({ userId, title: input.title, model: input.model, agentId: input.agentId ?? null })
    .returning();
  if (!row) throw new Error("conversation insert returned nothing");
  return row;
}

/** Returns false when the conversation doesn't exist or isn't this user's. */
export async function renameConversation(db: Db, userId: string, id: string, title: string): Promise<boolean> {
  const rows = await db
    .update(conversations)
    .set({ title })
    .where(and(eq(conversations.id, id), eq(conversations.userId, userId), isNull(conversations.deletedAt)))
    .returning({ id: conversations.id });
  return rows.length > 0;
}

export async function softDeleteConversation(db: Db, userId: string, id: string): Promise<boolean> {
  const rows = await db
    .update(conversations)
    .set({ deletedAt: new Date() })
    .where(and(eq(conversations.id, id), eq(conversations.userId, userId), isNull(conversations.deletedAt)))
    .returning({ id: conversations.id });
  return rows.length > 0;
}

async function touchConversation(db: Db, conversationId: string): Promise<void> {
  await db.update(conversations).set({ updatedAt: new Date() }).where(eq(conversations.id, conversationId));
}

// ───────────────────────── messages ─────────────────────────

export function toStoredMessage(m: DbMessage): StoredMessage {
  return {
    id: m.id,
    role: m.role === "assistant" ? "assistant" : "user",
    content: m.content,
    feedback: m.feedback === 1 || m.feedback === -1 ? (m.feedback as Feedback) : null,
    betterAnswer: m.betterAnswer,
    stopped: m.stopped,
    tokensOut: m.tokensOut,
    latencyMs: m.latencyMs,
    sources: m.sources ?? [],
    docSources: m.docSources ?? [],
    agentSteps: m.agentSteps ?? [],
    images: m.images ?? [],
  };
}

/** Messages of a conversation the user owns, oldest first. Empty if not theirs. */
export async function listMessages(db: Db, userId: string, conversationId: string): Promise<DbMessage[]> {
  const rows = await db
    .select({ m: messages })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(conversations.userId, userId),
        isNull(conversations.deletedAt),
        inArray(messages.role, ["user", "assistant"]),
      ),
    )
    .orderBy(asc(messages.createdAt), asc(messages.id));
  return rows.map((r) => r.m);
}

/**
 * Postgres text/jsonb can't hold U+0000. One stray NUL (e.g. a binary file from a tool, or a
 * model glitch) would make the whole insert fail and the answer be lost, so drop them.
 */
export function withoutNul<T>(value: T): T {
  if (typeof value === "string") return value.replaceAll("\u0000", "") as T;
  if (Array.isArray(value)) return value.map((v: unknown) => withoutNul(v)) as T;
  if (value && typeof value === "object" && !(value instanceof Date)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withoutNul(v)])) as T;
  }
  return value;
}

/**
 * Caller must already have checked ownership of `conversationId`
 * (via getConversation) — this is only used inside the chat flow.
 */
export async function insertMessage(
  db: Db,
  input: {
    id?: string;
    conversationId: string;
    role: "user" | "assistant";
    content: string;
    tokensIn?: number;
    tokensOut?: number;
    latencyMs?: number;
    stopped?: boolean;
    sources?: MessageSource[] | null;
    docSources?: DocSource[] | null;
    agentSteps?: AgentStep[] | null;
    images?: string[] | null;
  },
): Promise<DbMessage> {
  const [row] = await db.insert(messages).values(withoutNul(input)).returning();
  if (!row) throw new Error("message insert returned nothing");
  await touchConversation(db, input.conversationId);
  return row;
}

/**
 * For regenerate / edit: keep everything up to the last user message, delete
 * what came after it, and (for edit) replace that message's text.
 * Returns the (possibly updated) last user message, or null if there is none.
 * Caller must have checked ownership.
 */
export async function rewindToLastUserMessage(
  db: Db,
  conversationId: string,
  newContent?: string,
): Promise<DbMessage | null> {
  return db.transaction(async (tx) => {
    const [last] = await tx
      .select()
      .from(messages)
      .where(and(eq(messages.conversationId, conversationId), eq(messages.role, "user")))
      .orderBy(desc(messages.createdAt), desc(messages.id))
      .limit(1);
    if (!last) return null;

    await tx
      .delete(messages)
      .where(and(eq(messages.conversationId, conversationId), gt(messages.createdAt, last.createdAt)));

    if (newContent === undefined || newContent === last.content) return last;
    const [updated] = await tx
      .update(messages)
      .set({ content: newContent, createdAt: new Date() })
      .where(eq(messages.id, last.id))
      .returning();
    return updated ?? last;
  });
}

/** 👍 / 👎 / clear. Returns false if the message isn't an answer in one of this user's chats. */
export async function setFeedback(db: Db, userId: string, messageId: string, value: Feedback | 0, better?: string): Promise<boolean> {
  const rows = await db
    .update(messages)
    // A better version belongs to a 👎; it goes away with it.
    .set({ feedback: value === 0 ? null : value, ...(value !== -1 ? { betterAnswer: null } : better !== undefined && { betterAnswer: better || null }) })
    .where(
      and(
        eq(messages.id, messageId),
        eq(messages.role, "assistant"),
        exists(
          db
            .select({ one: sql`1` })
            .from(conversations)
            .where(
              and(
                eq(conversations.id, messages.conversationId),
                eq(conversations.userId, userId),
                isNull(conversations.deletedAt),
              ),
            ),
        ),
      ),
    )
    .returning({ id: messages.id });
  return rows.length > 0;
}

// ───────────────────────── daily usage / quota ─────────────────────────

/** YYYY-MM-DD in the app's timezone, so the quota resets at local midnight. */
export function usageDate(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/**
 * Atomically counts one message against today's quota.
 * Returns the new count, or null if the user was already at `limit`
 * (nothing is incremented in that case). `limit` null = unlimited.
 */
export async function consumeDailyMessage(
  db: Db,
  userId: string,
  date: string,
  limit: number | null,
): Promise<number | null> {
  const insert = db
    .insert(usageDaily)
    .values({ userId, date, messages: 1, tokens: 0 });
  const rows = await (limit === null
    ? insert.onConflictDoUpdate({
        target: [usageDaily.userId, usageDaily.date],
        set: { messages: sql`${usageDaily.messages} + 1` },
      })
    : insert.onConflictDoUpdate({
        target: [usageDaily.userId, usageDaily.date],
        set: { messages: sql`${usageDaily.messages} + 1` },
        setWhere: sql`${usageDaily.messages} < ${limit}`,
      })
  ).returning({ messages: usageDaily.messages });
  return rows[0]?.messages ?? null;
}

export async function addDailyTokens(db: Db, userId: string, date: string, tokens: number): Promise<void> {
  if (tokens <= 0) return;
  await db
    .update(usageDaily)
    .set({ tokens: sql`${usageDaily.tokens} + ${tokens}` })
    .where(and(eq(usageDaily.userId, userId), eq(usageDaily.date, date)));
}
