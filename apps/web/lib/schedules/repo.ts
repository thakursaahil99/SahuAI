import { and, asc, count, desc, eq, lte } from "drizzle-orm";
import { jobs, schedules, type Job, type Schedule } from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";
import { nextRun } from "./time";

export const MAX_SCHEDULES_PER_USER = 10;

export interface ScheduleDto {
  id: string;
  title: string;
  prompt: string;
  search: boolean;
  hour: number;
  minute: number;
  days: number[];
  timeZone: string;
  enabled: boolean;
  nextRunAt: string;
  lastRunAt: string | null;
}

export function toScheduleDto(s: Schedule): ScheduleDto {
  return {
    id: s.id,
    title: s.title,
    prompt: s.prompt,
    search: s.search,
    hour: s.hour,
    minute: s.minute,
    days: s.days,
    timeZone: s.timeZone,
    enabled: s.enabled,
    nextRunAt: s.nextRunAt.toISOString(),
    lastRunAt: s.lastRunAt?.toISOString() ?? null,
  };
}

export interface ScheduleInput {
  title: string;
  prompt: string;
  search: boolean;
  hour: number;
  minute: number;
  days: number[];
  timeZone: string;
  enabled: boolean;
}

export async function listSchedules(db: Db, userId: string): Promise<Schedule[]> {
  return db.select().from(schedules).where(eq(schedules.userId, userId)).orderBy(asc(schedules.createdAt));
}

export async function createSchedule(db: Db, userId: string, input: ScheduleInput, now = new Date()): Promise<Schedule | "full"> {
  const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(schedules).where(eq(schedules.userId, userId));
  if (n >= MAX_SCHEDULES_PER_USER) return "full";
  const [row] = await db
    .insert(schedules)
    .values({ ...input, userId, nextRunAt: nextRun(input, now) })
    .returning();
  return row!;
}

export async function updateSchedule(db: Db, userId: string, id: string, input: ScheduleInput, now = new Date()): Promise<Schedule | null> {
  const [row] = await db
    .update(schedules)
    .set({ ...input, nextRunAt: nextRun(input, now) })
    .where(and(eq(schedules.id, id), eq(schedules.userId, userId)))
    .returning();
  return row ?? null;
}

export async function deleteSchedule(db: Db, userId: string, id: string): Promise<boolean> {
  const rows = await db.delete(schedules).where(and(eq(schedules.id, id), eq(schedules.userId, userId))).returning({ id: schedules.id });
  return rows.length > 0;
}

export async function getSchedule(db: Db, userId: string, id: string): Promise<Schedule | null> {
  const [row] = await db.select().from(schedules).where(and(eq(schedules.id, id), eq(schedules.userId, userId)));
  return row ?? null;
}

/** Queues a run of this schedule as a background job. */
export async function queueScheduleRun(db: Db, s: Schedule): Promise<Job> {
  const [job] = await db
    .insert(jobs)
    .values({ userId: s.userId, kind: "scheduled", title: s.title, input: { scheduleId: s.id, prompt: s.prompt, search: s.search, timeZone: s.timeZone } })
    .returning();
  return job!;
}

/**
 * The scheduler tick (every minute): claims each due schedule by moving its nextRunAt forward
 * (conditional update, so two ticks or two servers never run it twice), then queues a job.
 * A server that was off for days runs a missed task once, not once per missed day.
 */
export async function claimDueSchedules(db: Db, now = new Date()): Promise<Job[]> {
  const due = await db
    .select()
    .from(schedules)
    .where(and(eq(schedules.enabled, true), lte(schedules.nextRunAt, now)))
    .limit(50);
  const queued: Job[] = [];
  for (const s of due) {
    const [claimed] = await db
      .update(schedules)
      .set({ nextRunAt: nextRun(s, now), lastRunAt: now })
      .where(and(eq(schedules.id, s.id), eq(schedules.nextRunAt, s.nextRunAt)))
      .returning();
    if (claimed) queued.push(await queueScheduleRun(db, claimed));
  }
  return queued;
}

export async function listScheduleRuns(db: Db, userId: string, limit = 30): Promise<Job[]> {
  return db
    .select()
    .from(jobs)
    .where(and(eq(jobs.userId, userId), eq(jobs.kind, "scheduled")))
    .orderBy(desc(jobs.createdAt))
    .limit(limit);
}

export async function getScheduleRun(db: Db, userId: string, id: string): Promise<Job | null> {
  const [row] = await db.select().from(jobs).where(and(eq(jobs.id, id), eq(jobs.userId, userId), eq(jobs.kind, "scheduled")));
  return row ?? null;
}
