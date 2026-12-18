import { sql } from "drizzle-orm";
import type { AgentStep, ChatSource, DocSource } from "@sahu/shared";
import type { EvalResult } from "../evals/grade";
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
  /** Opt-in (Phase 16): Sahu may save lasting facts from chats by itself. */
  autoMemory?: boolean;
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
    /** 🤖 Custom Sahu Agent this chat talks to (Phase 16). No FK: an agent deleted later just turns the chat back into plain Sahu. */
    agentId: uuid("agent_id"),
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
    /** The user's own better version of a 👎 answer (Phase 18): the "chosen" side of a preference pair. */
    betterAnswer: text("better_answer"),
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
    /** "manual" = the user said "yaad rakhna" or typed it in Settings; "auto" = background memory (Phase 16, opt-in). */
    source: text("source").notNull().default("manual"),
    /** nomic-embed-text vector (768, same as document chunks) for picking relevant facts; filled lazily. */
    embedding: vector("embedding", { dimensions: 768 }),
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

// ───────────────────────── Phase 16: canvas, custom agents, scheduled tasks ─────────────────────────

/** ✍️ Canvas: a document / code / HTML page the user and Sahu edit together, with every version kept. */
export const canvases = pgTable(
  "canvases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id").references(() => conversations.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    /** "doc" (Markdown), "code", or "html" (live preview). */
    kind: text("kind").notNull(),
    language: text("language"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("canvases_user_updated_idx").on(t.userId, t.updatedAt.desc())],
);

export const canvasVersions = pgTable(
  "canvas_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    canvasId: uuid("canvas_id")
      .notNull()
      .references(() => canvases.id, { onDelete: "cascade" }),
    /** 1, 2, 3… per canvas. */
    n: integer("n").notNull(),
    content: text("content").notNull(),
    /** "user" (typed/saved) or "ai" (Sahu edited it). */
    author: text("author").notNull(),
    /** What was asked ("make it formal"), for the version list. */
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("canvas_versions_canvas_n_idx").on(t.canvasId, t.n)],
);

/** 🤖 Custom Sahu Agents: the user's own assistants (instructions, tools, knowledge base, starters). */
export const sahuAgents = pgTable(
  "sahu_agents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    emoji: text("emoji").notNull().default("🤖"),
    description: text("description").notNull().default(""),
    instructions: text("instructions").notNull(),
    /** Agent-mode tools it may use (empty = plain chat). */
    tools: jsonb("tools").$type<string[]>().notNull().default([]),
    starters: jsonb("starters").$type<string[]>().notNull().default([]),
    /** The owner's knowledge base it searches (only in the owner's own chats; others can't read it). */
    knowledgeBaseId: uuid("knowledge_base_id").references(() => knowledgeBases.id, { onDelete: "set null" }),
    /** Set = anyone logged in with the link can chat with it. */
    shareToken: text("share_token").unique(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("sahu_agents_owner_idx").on(t.ownerId)],
);

/** ⏰ Scheduled tasks ("Har subah 8 baje meri news summary bhejo"): run on the job queue, delivered as notifications. */
export const schedules = pgTable(
  "schedules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    prompt: text("prompt").notNull(),
    /** Search the web first (news, prices…). */
    search: boolean("search").notNull().default(true),
    hour: smallint("hour").notNull(),
    minute: smallint("minute").notNull().default(0),
    /** 0 = Sunday … 6 = Saturday; empty = every day. */
    days: jsonb("days").$type<number[]>().notNull().default([]),
    timeZone: text("time_zone").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }).notNull(),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("schedules_due_idx").on(t.enabled, t.nextRunAt), index("schedules_user_idx").on(t.userId)],
);

// ───────────────────────── Phase 17: MCP server access tokens ─────────────────────────

/** Personal tokens for using Sahu as an MCP server from other apps. Only a SHA-256 hash is stored. */
export const apiTokens = pgTable(
  "api_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    /** First characters, to tell tokens apart in the list ("sahu_ab12…"). */
    prefix: text("prefix").notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("api_tokens_user_idx").on(t.userId)],
);

// ───────────────────────── Phase 18: guardrail log + model evals ─────────────────────────

/** What the guardrails stopped or cut out, for admin review (/admin → Safety). */
export const guardEvents = pgTable(
  "guard_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** "input" | "output" | "injection" */
    kind: text("kind").notNull(),
    category: text("category").notNull(),
    /** "rules" | "model" */
    by: text("by").notNull(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    /** Masked and shortened; null for self-harm (private). */
    excerpt: text("excerpt"),
    origin: text("origin"),
    reviewed: boolean("reviewed").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index("guard_events_created_idx").on(t.createdAt.desc())],
);

/** One eval of one model version (lib/evals). `digest` pins the exact weights behind the tag. */
export const evalRuns = pgTable(
  "eval_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id").references(() => jobs.id, { onDelete: "set null" }),
    model: text("model").notNull(),
    digest: text("digest"),
    /** "quick" | "full"; only full runs count for the promotion gate. */
    mode: text("mode").notNull(),
    /** Hash of the case files: runs on different cases are never compared. */
    suite: text("suite").notNull(),
    total: integer("total").notNull(),
    status: text("status").$type<"running" | "done" | "failed" | "cancelled">().notNull().default("running"),
    error: text("error"),
    results: jsonb("results").$type<EvalResult[]>().notNull().default([]),
    createdAt: createdAt(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("eval_runs_model_idx").on(t.model, t.createdAt.desc())],
);

/**
 * Lessons (continuous learning): a question + the corrected answer a user wrote after 👎. Used right
 * away for that user's similar questions; for everyone only if the user allowed training and the
 * admin approved it ("shared"). Training data for the next model version comes from the same pairs.
 */
export const lessons = pgTable(
  "lessons",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Who taught it; null = written by the admin. */
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    /** The answer it corrects (unique: editing the better answer updates the lesson). */
    messageId: uuid("message_id")
      .unique()
      .references(() => messages.id, { onDelete: "cascade" }),
    question: text("question").notNull(),
    answer: text("answer").notNull(),
    /** private = only its author; pending = waiting for the admin; approved = everyone; rejected = author only. */
    shared: text("shared").$type<"private" | "pending" | "approved" | "rejected">().notNull().default("private"),
    /** nomic-embed-text vector of the question, filled lazily. */
    embedding: vector("embedding", { dimensions: 768 }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("lessons_shared_idx").on(t.shared), index("lessons_user_idx").on(t.userId)],
);

export type Lesson = typeof lessons.$inferSelect;
export type GuardEventRow = typeof guardEvents.$inferSelect;
export type EvalRun = typeof evalRuns.$inferSelect;
export type User = typeof users.$inferSelect;
export type ApiToken = typeof apiTokens.$inferSelect;
export type Canvas = typeof canvases.$inferSelect;
export type CanvasVersion = typeof canvasVersions.$inferSelect;
export type SahuAgent = typeof sahuAgents.$inferSelect;
export type Schedule = typeof schedules.$inferSelect;
export type UserMemory = typeof userMemories.$inferSelect;
export type Conversation = typeof conversations.$inferSelect;
export type DbMessage = typeof messages.$inferSelect;
export type DbDocument = typeof documents.$inferSelect;
export type KnowledgeBase = typeof knowledgeBases.$inferSelect;
export type Job = typeof jobs.$inferSelect;
export type Notification = typeof notifications.$inferSelect;
