import { and, count, desc, eq, gte, inArray } from "drizzle-orm";
import { jobs, type Job } from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";

/** What the research UI gets (never another user's job). */
export interface ResearchJobDto {
  id: string;
  title: string;
  question: string;
  status: Job["status"];
  progress: Record<string, unknown> | null;
  result: Record<string, unknown> | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export function toResearchDto(j: Job, withResult = true): ResearchJobDto {
  return {
    id: j.id,
    title: String(j.result?.title ?? j.title),
    question: String(j.input.question ?? ""),
    status: j.status,
    progress: j.progress ?? null,
    result: withResult ? (j.result ?? null) : null,
    error: j.error,
    createdAt: j.createdAt.toISOString(),
    finishedAt: j.finishedAt?.toISOString() ?? null,
  };
}

export async function listResearch(db: Db, userId: string): Promise<Job[]> {
  return db
    .select()
    .from(jobs)
    .where(and(eq(jobs.userId, userId), eq(jobs.kind, "research")))
    .orderBy(desc(jobs.createdAt))
    .limit(50);
}

export async function getResearch(db: Db, userId: string, id: string): Promise<Job | null> {
  const [row] = await db
    .select()
    .from(jobs)
    .where(and(eq(jobs.id, id), eq(jobs.userId, userId), eq(jobs.kind, "research")));
  return row ?? null;
}

export async function createResearch(db: Db, userId: string, question: string): Promise<Job> {
  const [row] = await db
    .insert(jobs)
    .values({ userId, kind: "research", title: question.slice(0, 120), input: { question } })
    .returning();
  return row!;
}

/** Reports started in the last 24 h and how many are still waiting/running. */
export async function researchUsage(db: Db, userId: string): Promise<{ today: number; active: number }> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [[today], [active]] = await Promise.all([
    db.select({ n: count() }).from(jobs).where(and(eq(jobs.userId, userId), eq(jobs.kind, "research"), gte(jobs.createdAt, since))),
    db
      .select({ n: count() })
      .from(jobs)
      .where(and(eq(jobs.userId, userId), eq(jobs.kind, "research"), inArray(jobs.status, ["queued", "running"]))),
  ]);
  return { today: today?.n ?? 0, active: active?.n ?? 0 };
}

export async function deleteResearch(db: Db, userId: string, id: string): Promise<boolean> {
  const rows = await db
    .delete(jobs)
    .where(and(eq(jobs.id, id), eq(jobs.userId, userId), eq(jobs.kind, "research")))
    .returning({ id: jobs.id });
  return rows.length > 0;
}
