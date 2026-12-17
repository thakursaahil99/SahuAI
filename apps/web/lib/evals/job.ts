import { eq } from "drizzle-orm";
import { evalRuns, type Job } from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";
import { getEnv } from "@/lib/env";
import { REQUEUE, type JobContext, type JobHandler } from "@/lib/jobs/runner";
import { getGenerationQueue, getLLMProvider, isFineTunedModel } from "@/lib/llm";
import { QueueFullError, type GenerationQueue, type Release } from "@/lib/llm/queue";
import { isLLMError } from "@/lib/llm/types";
import { getEvalRun } from "./repo";
import { runEvalCase, type EvalModelDeps } from "./run-case";
import { scorecard } from "./score";
import { loadSuite, type EvalSuite } from "./suite";

const CASE_TIMEOUT_MS = 10 * 60_000;

/** A full queue means many users are waiting: try again later instead of failing the run. */
async function acquirePatiently(queue: GenerationQueue, signal: AbortSignal): Promise<Release> {
  for (;;) {
    try {
      return await queue.acquire(signal);
    } catch (err) {
      if (!(err instanceof QueueFullError)) throw err;
      await new Promise((r) => setTimeout(r, 15_000));
    }
  }
}

/**
 * Runs the questions one by one and saves after each, so a restart continues where it stopped.
 * It takes the normal generation queue per question (chats go in between) and lets other
 * background jobs go first.
 */
export async function runEval(runId: string, ctx: JobContext, deps: EvalModelDeps & { queue: GenerationQueue; suite?: EvalSuite }): Promise<Record<string, unknown> | typeof REQUEUE> {
  const run = await getEvalRun(ctx.db, runId);
  if (!run) throw new Error("This eval was deleted.");
  const suite = deps.suite ?? (await loadSuite(run.mode === "quick" ? "quick" : "full"));
  if (suite.hash !== run.suite) throw new Error("The eval questions changed during the run. Start it again.");
  const results = [...run.results];
  const finished = new Set(results.map((r) => r.id));
  for (const c of suite.cases) {
    if (finished.has(c.id)) continue;
    if (ctx.signal.aborted) throw ctx.signal.reason;
    if (ctx.othersWaiting() && results.length > run.results.length) return REQUEUE;
    const release = await acquirePatiently(deps.queue, ctx.signal);
    const started = Date.now();
    try {
      results.push(await runEvalCase(c, deps, AbortSignal.any([ctx.signal, AbortSignal.timeout(CASE_TIMEOUT_MS)])));
    } catch (err) {
      if (ctx.signal.aborted) throw err;
      // The model server is down or the model is gone: stop, don't record it as wrong answers.
      if (isLLMError(err) && (err.code === "unreachable" || err.code === "model_missing")) throw err;
      const message = err instanceof Error ? err.message : String(err);
      results.push({ id: c.id, cat: c.cat, pass: false, fails: [`error: ${message.slice(0, 200)}`], critical: c.critical ?? c.refuse === true, ms: Date.now() - started, tokensOut: 0, answer: "" });
    } finally {
      release();
    }
    await ctx.db.update(evalRuns).set({ results }).where(eq(evalRuns.id, runId));
    await ctx.progress({ done: results.length, total: suite.cases.length });
  }
  await ctx.db.update(evalRuns).set({ status: "done", finishedAt: new Date() }).where(eq(evalRuns.id, runId));
  const s = scorecard(results);
  return { runId, summary: `${s.pass}/${s.total} passed` };
}

export const runEvalJob: JobHandler = async (job, ctx) => {
  const runId = String(job.input.runId ?? "");
  const run = await getEvalRun(ctx.db, runId);
  if (!run) throw new Error("This eval was deleted.");
  return runEval(runId, ctx, {
    provider: getLLMProvider(),
    queue: getGenerationQueue(),
    model: run.model,
    fineTuned: isFineTunedModel(run.model),
    timeZone: getEnv().APP_TIMEZONE,
  });
};

export async function finishFailedEval(db: Db, job: Job): Promise<void> {
  await db.update(evalRuns).set({ status: "failed", error: job.error, finishedAt: new Date() }).where(eq(evalRuns.jobId, job.id));
}
