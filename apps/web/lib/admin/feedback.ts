import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import type { FeedbackItem } from "@sahu/shared";
import { conversations, messages, users } from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";
import { estimateTokens } from "@/lib/llm/context";
import { maskSensitive } from "@/lib/memory/extract";

/** 👍/👎 viewer + training-data export for the admin (build prompt §4.7, §8.4). */

const consented = sql`(${users.settings} ->> 'trainingConsent') = 'true'`;

/** The user message right before a given answer, in the same conversation. */
const questionFor = sql<string | null>`(
  select q.content from ${messages} q
  where q.conversation_id = ${messages.conversationId}
    and q.role = 'user'
    and q.created_at < ${messages.createdAt}
  order by q.created_at desc
  limit 1
)`;

export async function listFeedback(
  db: Db,
  opts: { value: "all" | "up" | "down"; limit: number; before?: string },
): Promise<FeedbackItem[]> {
  const filters = [isNotNull(messages.feedback)];
  if (opts.value === "up") filters.push(eq(messages.feedback, 1));
  if (opts.value === "down") filters.push(eq(messages.feedback, -1));
  if (opts.before) filters.push(lt(messages.createdAt, new Date(opts.before)));

  const rows = await db
    .select({
      messageId: messages.id,
      value: messages.feedback,
      answer: messages.content,
      betterAnswer: messages.betterAnswer,
      question: questionFor,
      conversationTitle: conversations.title,
      userEmail: users.email,
      trainingConsent: consented,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .innerJoin(users, eq(users.id, conversations.userId))
    .where(and(...filters))
    .orderBy(desc(messages.createdAt))
    .limit(opts.limit);

  return rows.map((r) => ({
    messageId: r.messageId,
    value: r.value === 1 ? 1 : -1,
    question: r.question,
    answer: r.answer,
    betterAnswer: r.betterAnswer,
    conversationTitle: r.conversationTitle,
    userEmail: r.userEmail,
    trainingConsent: Boolean(r.trainingConsent),
    createdAt: r.createdAt.toISOString(),
  }));
}

/** Matches the training notebook's max_seq_length (training/scripts/validate-data.mjs). */
const MAX_EXAMPLE_TOKENS = 1900;

interface Turn {
  role: "user" | "assistant";
  content: string;
}

/**
 * Builds one training example ending in `answerIdx`: walks back through the
 * conversation, keeps strictly alternating user/assistant turns starting with
 * a user turn, and stops before the token budget is exceeded. Returns null
 * when no valid example can be made (e.g. no question before the answer).
 */
export function buildExample(turns: Turn[], answerIdx: number, maxTokens = MAX_EXAMPLE_TOKENS): Turn[] | null {
  const answer = turns[answerIdx];
  if (!answer || answer.role !== "assistant" || !answer.content.trim()) return null;

  const kept: Turn[] = [answer];
  let tokens = estimateTokens(answer.content);
  let expect: Turn["role"] = "user";
  for (let i = answerIdx - 1; i >= 0; i--) {
    const t = turns[i]!;
    if (t.role !== expect || !t.content.trim()) break; // a gap (e.g. a failed answer) ends the context
    const cost = estimateTokens(t.content);
    if (tokens + cost > maxTokens) break;
    kept.unshift(t);
    tokens += cost;
    expect = expect === "user" ? "assistant" : "user";
  }
  // Must start with a user turn.
  while (kept.length && kept[0]!.role !== "user") kept.shift();
  return kept.length >= 2 ? kept : null;
}

export interface TrainingExport {
  jsonl: string;
  examples: number;
  skipped: number;
}

/**
 * "Export as training data" (§4.7): 👍 answers from users who opted in to
 * training (Settings → privacy), in the same `{"messages":[…]}` JSONL format
 * as training/data/*.jsonl. 👎 answers are left out (they'd need a corrected
 * answer first), stopped answers too. Sensitive numbers and passwords are
 * masked again on the way out.
 */
export async function exportTrainingJsonl(db: Db, now: Date = new Date()): Promise<TrainingExport> {
  const liked = await db
    .select({ id: messages.id, conversationId: messages.conversationId })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .innerJoin(users, eq(users.id, conversations.userId))
    .where(
      and(
        eq(messages.feedback, 1),
        eq(messages.role, "assistant"),
        eq(messages.stopped, false),
        isNull(conversations.deletedAt),
        consented,
      ),
    );
  if (liked.length === 0) return { jsonl: "", examples: 0, skipped: 0 };

  const convIds = [...new Set(liked.map((l) => l.conversationId))];
  const all = await db
    .select({ id: messages.id, conversationId: messages.conversationId, role: messages.role, content: messages.content })
    .from(messages)
    .where(inArray(messages.conversationId, convIds))
    .orderBy(asc(messages.conversationId), asc(messages.createdAt));

  const byConv = new Map<string, typeof all>();
  for (const m of all) {
    const list = byConv.get(m.conversationId) ?? [];
    list.push(m);
    byConv.set(m.conversationId, list);
  }

  const lines: string[] = [];
  let skipped = 0;
  for (const l of liked) {
    const conv = byConv.get(l.conversationId) ?? [];
    const turns: Turn[] = conv.map((m) => ({
      role: m.role === "assistant" ? "assistant" : "user",
      content: maskSensitive(m.content),
    }));
    const example = buildExample(
      turns,
      conv.findIndex((m) => m.id === l.id),
    );
    if (!example) {
      skipped++;
      continue;
    }
    lines.push(
      JSON.stringify({
        messages: example,
        meta: { source: "user_feedback", messageId: l.id, exportedAt: now.toISOString() },
      }),
    );
  }
  return { jsonl: lines.length ? `${lines.join("\n")}\n` : "", examples: lines.length, skipped };
}

/**
 * Preference pairs for DPO (§14.11): a 👎 answer from an opted-in user who also wrote a better
 * one. TRL's conversational format: { prompt: [turns…], chosen: [answer], rejected: [answer] }.
 * Answers that were based on private documents or photos are left out: without them the pair
 * would teach the model to make things up.
 */
export async function exportPreferenceJsonl(db: Db, now: Date = new Date()): Promise<TrainingExport> {
  const rows = await db
    .select({ id: messages.id, conversationId: messages.conversationId, better: messages.betterAnswer, docSources: messages.docSources })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .innerJoin(users, eq(users.id, conversations.userId))
    .where(and(eq(messages.feedback, -1), isNotNull(messages.betterAnswer), eq(messages.role, "assistant"), isNull(conversations.deletedAt), consented));
  const lines: string[] = [];
  let skipped = 0;
  for (const r of rows) {
    const conv = await db
      .select({ id: messages.id, role: messages.role, content: messages.content, images: messages.images })
      .from(messages)
      .where(eq(messages.conversationId, r.conversationId))
      .orderBy(asc(messages.createdAt));
    const idx = conv.findIndex((m) => m.id === r.id);
    const example = buildExample(
      conv.map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: maskSensitive(m.content) })),
      idx,
    );
    const chosen = maskSensitive(r.better ?? "").trim();
    const rejected = example?.at(-1)?.content.trim();
    if (!example || !chosen || chosen === rejected || r.docSources?.length || conv[idx - 1]?.images?.length) {
      skipped++;
      continue;
    }
    lines.push(
      JSON.stringify({
        prompt: example.slice(0, -1),
        chosen: [{ role: "assistant", content: chosen }],
        rejected: [{ role: "assistant", content: rejected }],
        meta: { source: "user_edit", messageId: r.id, exportedAt: now.toISOString() },
      }),
    );
  }
  return { jsonl: lines.length ? `${lines.join("\n")}\n` : "", examples: lines.length, skipped };
}
