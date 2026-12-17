import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signup } from "@/lib/auth/service";
import { jobs, type Job } from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";
import { createTestDb } from "@/test/pglite";
import { JobRunner, type JobHandler } from "./runner";

let db: Db;
let close: () => Promise<void>;
let userId: string;
let other: string;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  userId = (await signup(db, { name: "Asha", email: "asha@example.com", password: "pakka-password-1" }, { mode: "open" })).user.id;
  other = (await signup(db, { name: "Ravi", email: "ravi@example.com", password: "pakka-password-1" }, { mode: "open" })).user.id;
});
afterAll(() => close());

async function newJob(kind = "echo", input: Record<string, unknown> = {}): Promise<Job> {
  const [row] = await db.insert(jobs).values({ userId, kind, title: "t", input }).returning();
  return row!;
}
const get = async (id: string) => (await db.select().from(jobs).where(eq(jobs.id, id)))[0]!;

describe("JobRunner", () => {
  it("runs a job, saves progress + result, then calls onFinished", async () => {
    const finished: [string, string][] = [];
    const echo: JobHandler = async (job, ctx) => {
      await ctx.progress({ step: "half" });
      return { echoed: job.input.msg };
    };
    const runner = new JobRunner({ db: () => db, handlers: { echo }, onFinished: async (j, o) => void finished.push([j.id, o]) });
    const job = await newJob("echo", { msg: "namaste" });
    runner.enqueue(job.id);
    await runner.idle();
    const row = await get(job.id);
    expect(row.status).toBe("done");
    expect(row.progress).toEqual({ step: "half" });
    expect(row.result).toEqual({ echoed: "namaste" });
    expect(row.finishedAt).toBeInstanceOf(Date);
    expect(finished).toEqual([[job.id, "done"]]);
  });

  it("records failures (and unknown kinds) as failed", async () => {
    const outcomes: string[] = [];
    const runner = new JobRunner({
      db: () => db,
      handlers: { boom: async () => Promise.reject(new Error("kaboom")) },
      onFinished: async (_j, o) => void outcomes.push(o),
    });
    const a = await newJob("boom");
    const b = await newJob("nope");
    runner.enqueue(a.id);
    runner.enqueue(b.id);
    await runner.idle();
    expect((await get(a.id)).status).toBe("failed");
    expect((await get(a.id)).error).toBe("kaboom");
    expect((await get(b.id)).error).toMatch(/no handler/);
    expect(outcomes).toEqual(["failed", "failed"]);
  });

  it("runs one at a time, in order", async () => {
    const order: string[] = [];
    let concurrent = 0;
    let maxConcurrent = 0;
    const slow: JobHandler = async (job) => {
      concurrent++;
      maxConcurrent = Math.max(maxConcurrent, concurrent);
      await new Promise((r) => setTimeout(r, 20));
      order.push(String(job.input.i));
      concurrent--;
      return {};
    };
    const runner = new JobRunner({ db: () => db, handlers: { slow } });
    for (const i of [1, 2, 3]) runner.enqueue((await newJob("slow", { i })).id);
    await runner.idle();
    expect(order).toEqual(["1", "2", "3"]);
    expect(maxConcurrent).toBe(1);
  });

  it("cancels a running job (handler sees the abort) and only for its owner", async () => {
    let started!: () => void;
    const startedP = new Promise<void>((r) => (started = r));
    const waits: JobHandler = (_job, ctx) =>
      new Promise((_res, rej) => {
        started();
        ctx.signal.addEventListener("abort", () => rej(new Error("aborted")));
      });
    const finished: string[] = [];
    const runner = new JobRunner({ db: () => db, handlers: { waits }, onFinished: async (_j, o) => void finished.push(o) });
    const job = await newJob("waits");
    runner.enqueue(job.id);
    await startedP;
    expect(await runner.cancel(other, job.id)).toBe(false); // someone else's job
    expect(await runner.cancel(userId, job.id)).toBe(true);
    await runner.idle();
    expect((await get(job.id)).status).toBe("cancelled");
    expect(finished).toEqual([]); // no "failed" notification for a cancel
  });

  it("skips a queued job that was cancelled before it started", async () => {
    let ran = false;
    const runner = new JobRunner({ db: () => db, handlers: { echo: async () => ((ran = true), {}) } });
    const job = await newJob("echo");
    expect(await runner.cancel(userId, job.id)).toBe(true);
    runner.enqueue(job.id);
    await runner.idle();
    expect(ran).toBe(false);
  });

  it("resume() re-queues jobs interrupted by a restart", async () => {
    const job = await newJob("echo");
    await db.update(jobs).set({ status: "running", startedAt: new Date() }).where(eq(jobs.id, job.id));
    const runner = new JobRunner({ db: () => db, handlers: { echo: async () => ({ ok: true }) } });
    expect(await runner.resume()).toBeGreaterThanOrEqual(1);
    await runner.idle();
    expect((await get(job.id)).status).toBe("done");
  });
});
