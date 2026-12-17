import { and, asc, eq, inArray } from "drizzle-orm";
import { jobs, type Job } from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";

/**
 * Background jobs (build prompt §14.3: "runs as a background job, so the user can close
 * the app"). Postgres-backed: the `jobs` table is the queue, so nothing is lost on restart —
 * queued and interrupted jobs run again when the server comes back. One job at a time,
 * because they all need the same GPU. No extra service (pg-boss would work too; this keeps
 * the embedded-database setup simple).
 */

export interface JobContext {
  db: Db;
  signal: AbortSignal;
  /** Saves live progress for the UI (debounced writes are the handler's job). */
  progress: (p: Record<string, unknown>) => Promise<void>;
  /** True when other jobs are waiting: a long job can return REQUEUE to let them go first. */
  othersWaiting: () => boolean;
}

/** Returned by a handler that saved its state and wants to continue later, behind the waiting jobs. */
export const REQUEUE = Symbol("requeue");

export type JobHandler = (job: Job, ctx: JobContext) => Promise<Record<string, unknown> | typeof REQUEUE>;

export interface JobRunnerOptions {
  db: () => Db;
  handlers: Record<string, JobHandler>;
  /** Called after a job ends (done/failed), e.g. to notify the user. */
  onFinished?: (job: Job, outcome: "done" | "failed") => Promise<void>;
  logError?: (err: unknown) => void;
}

export class JobRunner {
  private queue: string[] = [];
  private running: Promise<void> | null = null;
  private current: { id: string; abort: AbortController } | null = null;

  constructor(private opts: JobRunnerOptions) {}

  enqueue(id: string): void {
    if (this.queue.includes(id) || this.current?.id === id) return;
    this.queue.push(id);
    this.kick();
  }

  private kick(): void {
    this.running ??= this.drain().finally(() => {
      this.running = null;
      if (this.queue.length) this.kick(); // something was added just as the loop ended
    });
  }

  /** On server start: interrupted jobs go back to the queue, then everything queued runs. */
  async resume(): Promise<number> {
    const db = this.opts.db();
    await db.update(jobs).set({ status: "queued", startedAt: null }).where(eq(jobs.status, "running"));
    const rows = await db.select({ id: jobs.id }).from(jobs).where(eq(jobs.status, "queued")).orderBy(asc(jobs.createdAt));
    for (const r of rows) this.enqueue(r.id);
    return rows.length;
  }

  /** Cancels a queued or running job of this user. */
  async cancel(userId: string, id: string): Promise<boolean> {
    const db = this.opts.db();
    const [row] = await db
      .update(jobs)
      .set({ status: "cancelled", finishedAt: new Date() })
      .where(and(eq(jobs.id, id), eq(jobs.userId, userId), inArray(jobs.status, ["queued", "running"])))
      .returning({ id: jobs.id });
    if (!row) return false;
    this.queue = this.queue.filter((q) => q !== id);
    if (this.current?.id === id) this.current.abort.abort(new Error("cancelled"));
    return true;
  }

  /** Resolves when nothing is left to run (tests). */
  async idle(): Promise<void> {
    while (this.running) await this.running;
  }

  private async drain(): Promise<void> {
    for (let id = this.queue.shift(); id; id = this.queue.shift()) {
      try {
        await this.runOne(id);
      } catch (err) {
        this.opts.logError?.(err);
      }
    }
  }

  private async runOne(id: string): Promise<void> {
    const db = this.opts.db();
    // Claim it (skips jobs cancelled while waiting).
    const [job] = await db
      .update(jobs)
      .set({ status: "running", startedAt: new Date(), error: null })
      .where(and(eq(jobs.id, id), eq(jobs.status, "queued")))
      .returning();
    if (!job) return;

    const handler = this.opts.handlers[job.kind];
    const abort = new AbortController();
    this.current = { id, abort };
    let outcome: "done" | "failed" = "done";
    try {
      if (!handler) throw new Error(`no handler for job kind "${job.kind}"`);
      const result = await handler(job, {
        db,
        signal: abort.signal,
        othersWaiting: () => this.queue.length > 0,
        progress: async (p) => {
          await db.update(jobs).set({ progress: p }).where(eq(jobs.id, id));
        },
      });
      if (abort.signal.aborted) return; // cancelled: status already set
      if (result === REQUEUE) {
        await db.update(jobs).set({ status: "queued", startedAt: null }).where(and(eq(jobs.id, id), eq(jobs.status, "running")));
        this.queue.push(id);
        return;
      }
      await db.update(jobs).set({ status: "done", result, finishedAt: new Date() }).where(eq(jobs.id, id));
    } catch (err) {
      if (abort.signal.aborted) return;
      outcome = "failed";
      this.opts.logError?.(err);
      const message = err instanceof Error ? err.message : String(err);
      await db
        .update(jobs)
        .set({ status: "failed", error: message.slice(0, 500), finishedAt: new Date() })
        .where(eq(jobs.id, id));
    } finally {
      this.current = null;
    }
    const [finished] = await db.select().from(jobs).where(eq(jobs.id, id));
    if (finished) await this.opts.onFinished?.(finished, outcome).catch((err: unknown) => this.opts.logError?.(err));
  }
}
