import { sql } from "drizzle-orm";
import type { AgentStep, ChatSource, DocSource } from "@sahu/shared";
import {
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
} from "drizzle-orm/pg-core";

/**
 * Database schema (build prompt §6). Phase 2 tables: users, refresh_tokens,
 * conversations, messages, invites, usage_daily.
 * Phase 4: documents, chunks (pgvector + tsvector), knowledge_bases. Phase 6: user_memories.
 *
 * After changing this file: `pnpm --filter @sahu/web db:generate` to write a new
 * SQL migration into ./drizzle (commit it). The app applies pending migrations
 * on startup (instrumentation.ts).
 */

export const userRole = pgEnum("user_role", ["user", "admin"]);
export const messageRole = pgEnum("message_role", ["user", "assistant", "system"]);

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export interface UserSettings {
  theme?: "dark" | "light" | "amoled" | "system" | "auto";
  searchMode?: "auto" | "on" | "off";
  memory?: boolean;
  /** Opt-in for using this user's 👍/👎 data in future fine-tunes (§8.4). */
  trainingConsent?: boolean;
}

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Stored lower-cased; see normalizeEmail(). */
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    name: text("name").notNull(),
    role: userRole("role").notNull().default("user"),
    settings: jsonb("settings").$type<UserSettings>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("users_email_key").on(t.email)],
);

export const refreshTokens = pgTable(
  "refresh_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** sha256 of the random token. The raw token only ever lives in the user's cookie. */
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("refresh_tokens_hash_key").on(t.tokenHash), index("refresh_tokens_user_idx").on(t.userId)],
);

export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull().default("Nayi chat"),
    /** Rolling summary of older turns (memory, Phase 6). */
    summary: text("summary"),
    model: text("model").notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    /** Soft delete: hidden everywhere, purged later by a maintenance job. */
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [index("conversations_user_updated_idx").on(t.userId, t.updatedAt.desc())],
);

/** Same shape as the SSE "sources" event; stored as-is in messages.sources. */
export type MessageSource = ChatSource;

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    role: messageRole("role").notNull(),
    content: text("content").notNull(),
    sources: jsonb("sources").$type<MessageSource[]>(),
    /** Document passages the answer was based on (Phase 4). */
    docSources: jsonb("doc_sources").$type<DocSource[]>(),
    /** Agent mode: the tool steps behind this answer (Phase 12). */
    agentSteps: jsonb("agent_steps").$type<AgentStep[]>(),
    /** 📷 Photos sent with a user message (Phase 14): shrunk data URLs, at most 3. */
    images: jsonb("images").$type<string[]>(),
    tokensIn: integer("tokens_in"),
    tokensOut: integer("tokens_out"),
    latencyMs: integer("latency_ms"),
    /** 1 = 👍, -1 = 👎, null = no feedback. */
    feedback: smallint("feedback"),
    /** True when the user pressed Stop and only part of the answer was generated. */
    stopped: boolean("stopped").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    index("messages_conversation_created_idx").on(t.conversationId, t.createdAt),
    check("messages_feedback_check", sql`${t.feedback} IS NULL OR ${t.feedback} IN (-1, 1)`),
  ],
);

export const invites = pgTable("invites", {
  code: text("code").primaryKey(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  usedBy: uuid("used_by").references(() => users.id, { onDelete: "set null" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  createdAt: createdAt(),
});

export const usageDaily = pgTable(
  "usage_daily",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Calendar day in APP_TIMEZONE (so the quota resets at local midnight). */
    date: date("date").notNull(),
    messages: integer("messages").notNull().default(0),
    tokens: integer("tokens").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.date] })],
);

/**
 * "Saved facts" (build prompt §4.4): things the user explicitly asked Sahu to
 * remember ("yaad rakhna …"). Injected into the system prompt; viewable and
 * deletable in Settings. Sensitive numbers are masked before storage.
 */
export const userMemories = pgTable(
  "user_memories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    content: text("content").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("user_memories_user_created_idx").on(t.userId, t.createdAt)],
);

// ───────────────────────── Phase 4: documents + RAG ─────────────────────────

export const documentStatus = pgEnum("document_status", ["processing", "ready", "failed"]);

/** nomic-embed-text = 768 dims. Changing the embed model means a new migration + re-index. */
export const EMBEDDING_DIMENSIONS = 768;

const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

/** Reusable collections of documents ("Knowledge Base", §4.3). */
export const knowledgeBases = pgTable(
  "knowledge_bases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    createdAt: createdAt(),
  },
  (t) => [index("knowledge_bases_user_idx").on(t.userId)],
);

export const documents = pgTable(
  "documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Uploaded into a chat → used automatically for that chat's messages. */
    conversationId: uuid("conversation_id").references(() => conversations.id, { onDelete: "set null" }),
    knowledgeBaseId: uuid("knowledge_base_id").references(() => knowledgeBases.id, { onDelete: "cascade" }),
    /** Display name only — the file on disk is stored under the document id. */
    filename: text("filename").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    status: documentStatus("status").notNull().default("processing"),
    /** Friendly reason when status = failed. */
    error: text("error"),
    pages: integer("pages"),
    chunkCount: integer("chunk_count").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    index("documents_user_created_idx").on(t.userId, t.createdAt.desc()),
    index("documents_conversation_idx").on(t.conversationId),
    index("documents_kb_idx").on(t.knowledgeBaseId),
  ],
);

export const chunks = pgTable(
  "chunks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    /** Denormalised owner: every retrieval query filters on it (§12 RAG isolation). */
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Order inside the document. */
    idx: integer("idx").notNull(),
    content: text("content").notNull(),
    /** 1-based PDF page; null for formats without pages. */
    page: integer("page"),
    /** Nearest heading above the chunk ("keep headings", §4.3). */
    heading: text("heading"),
    embedding: vector("embedding", { dimensions: EMBEDDING_DIMENSIONS }).notNull(),
    /** 'simple' config: no English stemming, so Hindi / Hinglish words are kept as-is. */
    tsv: tsvector("tsv")
      .notNull()
      .generatedAlwaysAs(sql`to_tsvector('simple', coalesce(heading, '') || ' ' || content)`),
  },
  (t) => [
    index("chunks_embedding_hnsw_idx").using("hnsw", t.embedding.op("vector_cosine_ops")),
    index("chunks_tsv_gin_idx").using("gin", t.tsv),
    index("chunks_user_document_idx").on(t.userId, t.documentId),
  ],
);

/**
 * Server-wide settings the admin can change at runtime (Phase 8): sign-up mode,
 * daily message limit, … One row per key; when a key is missing the value from
 * .env is used (see lib/admin/settings.ts).
 */
export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
});

/**
 * Every agent tool call (Phase 12, build prompt §14.2): an audit log, and the source of the
 * per-user daily cap. Arguments are not stored (they can contain personal text).
 */
export const toolCalls = pgTable(
  "tool_calls",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tool: text("tool").notNull(),
    ok: boolean("ok").notNull(),
    durationMs: integer("duration_ms").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("tool_calls_user_created_idx").on(t.userId, t.createdAt)],
);

/**
 * Background jobs (Phase 13+): Deep Research reports, scheduled tasks. One in-process worker
 * runs them in order (lib/jobs); queued/running jobs are picked up again after a restart.
 */
export const jobStatus = pgEnum("job_status", ["queued", "running", "done", "failed", "cancelled"]);
export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** "research" | "scheduled" … */
    kind: text("kind").notNull(),
    status: jobStatus("status").notNull().default("queued"),
    title: text("title").notNull(),
    input: jsonb("input").$type<Record<string, unknown>>().notNull(),
    /** Live progress for the UI (step, counts, log lines). */
    progress: jsonb("progress").$type<Record<string, unknown>>(),
    result: jsonb("result").$type<Record<string, unknown>>(),
    error: text("error"),
    createdAt: createdAt(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("jobs_user_created_idx").on(t.userId, t.createdAt.desc()), index("jobs_status_idx").on(t.status)],
);

/** In-app notifications (bell); also sent as Web Push when the user turned that on. */
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    body: text("body").notNull(),
    /** Where clicking it goes (same-origin path). */
    url: text("url"),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("notifications_user_created_idx").on(t.userId, t.createdAt.desc())],
);

/** Web Push subscriptions (one per browser/device). Keys are the browser's, not secrets of ours. */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("push_subscriptions_user_idx").on(t.userId)],
);

export type User = typeof users.$inferSelect;
export type UserMemory = typeof userMemories.$inferSelect;
export type Conversation = typeof conversations.$inferSelect;
export type DbMessage = typeof messages.$inferSelect;
export type DbDocument = typeof documents.$inferSelect;
export type KnowledgeBase = typeof knowledgeBases.$inferSelect;
export type Job = typeof jobs.$inferSelect;
export type Notification = typeof notifications.$inferSelect;
