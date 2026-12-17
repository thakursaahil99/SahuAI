import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signup } from "@/lib/auth/service";
import { schedules } from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";
import { GenerationQueue } from "@/lib/llm/queue";
import type { LLMChatParams, LLMProvider } from "@/lib/llm/types";
import { createTestDb } from "@/test/pglite";
import { claimDueSchedules, createSchedule, deleteSchedule, listScheduleRuns, MAX_SCHEDULES_PER_USER } from "./repo";
import { runScheduledPrompt } from "./run";
import { scheduleInputSchema } from "./schema";
import { nextRun, parseScheduleText, zonedToUtc } from "./time";

const IST = "Asia/Kolkata";

describe("nextRun", () => {
  it("daily 08:00 IST: later today, else tomorrow", () => {
    const r = { hour: 8, minute: 0, days: [], timeZone: IST };
    // 2026-12-17 01:00 UTC = 06:30 IST → today 08:00 IST = 02:30 UTC
    expect(nextRun(r, new Date("2026-12-17T01:00:00Z")).toISOString()).toBe("2026-12-17T02:30:00.000Z");
    // 03:00 UTC = 08:30 IST → tomorrow
    expect(nextRun(r, new Date("2026-12-17T03:00:00Z")).toISOString()).toBe("2026-12-18T02:30:00.000Z");
  });
  it("respects weekdays (2026-12-17 is a Thursday)", () => {
    const r = { hour: 9, minute: 30, days: [1], timeZone: IST }; // Mondays
    expect(nextRun(r, new Date("2026-12-17T00:00:00Z")).toISOString()).toBe("2026-12-21T04:00:00.000Z");
  });
  it("handles DST zones", () => {
    // New York: 2026-03-08 clocks jump 02:00 → 03:00. 09:00 EDT = 13:00 UTC.
    expect(zonedToUtc(2026, 3, 9, 9, 0, "America/New_York").toISOString()).toBe("2026-03-09T13:00:00.000Z");
    expect(zonedToUtc(2026, 3, 6, 9, 0, "America/New_York").toISOString()).toBe("2026-03-06T14:00:00.000Z");
  });
});

describe("parseScheduleText", () => {
  it("reads Hinglish, Hindi and English times", () => {
    expect(parseScheduleText("Har subah 8 baje meri news summary bhejo")).toEqual({ hour: 8, minute: 0, days: [] });
    expect(parseScheduleText("roz shaam 7 baje cricket score")).toEqual({ hour: 19, minute: 0, days: [] });
    expect(parseScheduleText("every Monday at 9:30 pm")).toEqual({ hour: 21, minute: 30, days: [1] });
    expect(parseScheduleText("weekdays 7am traffic update")).toEqual({ hour: 7, minute: 0, days: [1, 2, 3, 4, 5] });
    expect(parseScheduleText("रोज़ सुबह 6 बजे")).toEqual({ hour: 6, minute: 0, days: [] });
    expect(parseScheduleText("summarize news")).toBeNull();
  });
  it("schema rejects bad zones and dedupes days", () => {
    expect(scheduleInputSchema.safeParse({ title: "x", prompt: "do it now", hour: 8, timeZone: "Mars/Base" }).success).toBe(false);
    expect(scheduleInputSchema.parse({ title: "x", prompt: "do it now", hour: 8, timeZone: IST, days: [3, 1, 3] }).days).toEqual([1, 3]);
  });
});

describe("scheduler (DB)", () => {
  let db: Db;
  let close: () => Promise<void>;
  let userId: string;
  beforeAll(async () => {
    ({ db, close } = await createTestDb());
    userId = (await signup(db, { name: "Asha", email: "asha@example.com", password: "pakka-password-1" }, { mode: "open" })).user.id;
  });
  afterAll(() => close());

  const input = { title: "Morning news", prompt: "Top 5 India news", search: true, hour: 8, minute: 0, days: [], timeZone: IST, enabled: true };

  it("claims a due task once, queues a job, and moves nextRunAt forward", async () => {
    const s = await createSchedule(db, userId, input, new Date("2026-12-17T00:00:00Z"));
    expect(s).not.toBe("full");
    const id = (s as { id: string }).id;
    expect(await claimDueSchedules(db, new Date("2026-12-17T02:00:00Z"))).toHaveLength(0); // not yet
    const at = new Date("2026-12-17T02:31:00Z");
    const [a, b] = await Promise.all([claimDueSchedules(db, at), claimDueSchedules(db, at)]);
    expect(a.length + b.length).toBe(1); // never twice
    const [row] = await db.select().from(schedules).where(eq(schedules.id, id));
    expect(row!.nextRunAt.toISOString()).toBe("2026-12-18T02:30:00.000Z");
    const runs = await listScheduleRuns(db, userId);
    expect(runs[0]!.input).toMatchObject({ prompt: "Top 5 India news", search: true });
    // A server that was off for 3 days runs it once, then schedules the next one in the future.
    const later = new Date("2026-12-21T05:00:00Z");
    expect(await claimDueSchedules(db, later)).toHaveLength(1);
    const [row2] = await db.select().from(schedules).where(eq(schedules.id, id));
    expect(row2!.nextRunAt.getTime()).toBeGreaterThan(later.getTime());
    await deleteSchedule(db, userId, id);
  });

  it("disabled tasks don't run, and there's a per-user cap", async () => {
    await createSchedule(db, userId, { ...input, enabled: false }, new Date("2026-12-17T00:00:00Z"));
    expect(await claimDueSchedules(db, new Date("2026-12-30T00:00:00Z"))).toHaveLength(0);
    for (let i = 1; i < MAX_SCHEDULES_PER_USER; i++) await createSchedule(db, userId, input);
    expect(await createSchedule(db, userId, input)).toBe("full");
  });
});

describe("runScheduledPrompt", () => {
  it("searches first, answers with sources, and says it's automatic", async () => {
    const seen: LLMChatParams[] = [];
    const provider: LLMProvider = {
      name: "fake",
      async *chatStream(p) {
        seen.push(p);
        yield { type: "content", text: "1. News one [1]" };
        yield { type: "done", tokensIn: 1, tokensOut: 1 };
      },
    };
    const out = await runScheduledPrompt(
      { title: "Morning news", prompt: "Top India news", search: true },
      {
        provider,
        queue: new GenerationQueue(1, 5),
        model: "m",
        timeZone: IST,
        search: async (q) => ({ status: "ok", query: q, sources: [{ n: 1, title: "N", url: "https://n.example", domain: "n.example" }], passages: [{ n: 1, text: "Big news" }] }),
      },
      new AbortController().signal,
    );
    expect(out).toEqual({ title: "Morning news", markdown: "1. News one [1]", sources: [{ n: 1, title: "N", url: "https://n.example", domain: "n.example" }] });
    expect(seen[0]!.messages[0]!.content).toContain("Big news");
    expect(seen[0]!.messages[1]!.content).toContain("scheduled task");
  });
});
