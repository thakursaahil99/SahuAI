import "server-only";
import { getDb } from "@/lib/db/client";
import type { Job } from "@/lib/db/schema";
import { getEnv } from "@/lib/env";
import { getGenerationQueue, getLLMProvider, getModelSetup } from "@/lib/llm";
import { formatPromptDate } from "@/lib/llm/system-prompt";
import { notifyUser } from "@/lib/notify";
import { runDeepResearch, type ResearchProgress } from "@/lib/research/deep";
import { getWebSearchDeps } from "@/lib/search";
import { runWebSearch } from "@/lib/search/pipeline";
import { runScheduledPrompt } from "@/lib/schedules/run";
import { finishFailedEval, runEvalJob } from "@/lib/evals/job";
import { JobRunner, type JobHandler } from "./runner";

/** Deep Research job: input { question } → result { title, markdown, sources, … }. */
const research: JobHandler = async (job, ctx) => {
  const env = getEnv();
  const question = String(job.input.question ?? "");
  const web = getWebSearchDeps();
  if (!web) throw new Error("Web search is turned off on this server, so research can't run.");
  // A bit wider than chat search: more results and pages per sub-question.
  const deep = { ...web, limits: { results: 8, pages: 4, passages: 5 } };
  const { choice } = await getModelSetup(ctx.db);
  let last = 0;
  const report = await runDeepResearch(
    question,
    {
      provider: getLLMProvider(),
      queue: getGenerationQueue(),
      model: choice.main,
      search: (q, signal) => runWebSearch(q, q, deep, signal, () => {}),
      today: formatPromptDate(new Date(), env.APP_TIMEZONE),
      maxQuestions: env.RESEARCH_MAX_QUESTIONS,
      logError: (err) => console.warn("[research]", err instanceof Error ? err.message : err),
    },
    ctx.signal,
    async (p: ResearchProgress) => {
      // At most one progress write every 1.5 s (plus every step change).
      const now = Date.now();
      if (now - last < 1500 && p.step !== "done") return;
      last = now;
      await ctx.progress(p as unknown as Record<string, unknown>);
    },
  );
  return report as unknown as Record<string, unknown>;
};

/** ⏰ Scheduled task run (Phase 16): input { scheduleId, prompt, search, timeZone } → { title, markdown, sources }. */
const scheduled: JobHandler = async (job, ctx) => {
  const env = getEnv();
  const web = getWebSearchDeps();
  const { choice } = await getModelSetup(ctx.db);
  const timeZone = String(job.input.timeZone ?? env.APP_TIMEZONE);
  await ctx.progress({ step: job.input.search && web ? "searching" : "writing" });
  const out = await runScheduledPrompt(
    { title: job.title, prompt: String(job.input.prompt ?? ""), search: Boolean(job.input.search) },
    {
      provider: getLLMProvider(),
      queue: getGenerationQueue(),
      model: choice.main,
      timeZone,
      search: web ? (q, signal) => runWebSearch(q, q, web, signal, () => {}) : null,
    },
    ctx.signal,
  );
  return out as unknown as Record<string, unknown>;
};

async function onFinished(job: Job, outcome: "done" | "failed") {
  const db = getDb();
  if (job.kind === "scheduled") {
    const text = String(job.result?.markdown ?? "").replace(/[#*_>`\[\]]/g, "").replace(/\s+/g, " ").trim();
    await notifyUser(db, job.userId, {
      title: outcome === "done" ? `⏰ ${job.title}` : `⏰ ${job.title} — couldn't run`,
      body: outcome === "done" ? text.slice(0, 180) : (job.error ?? "Something went wrong"),
      url: `/tasks/runs/${job.id}`,
    });
    return;
  }
  if (job.kind === "eval") {
    if (outcome === "failed") await finishFailedEval(db, job);
    await notifyUser(db, job.userId, {
      title: outcome === "done" ? `🧪 ${job.title}: ${String(job.result?.summary ?? "done")}` : `🧪 ${job.title} — couldn't finish`,
      body: outcome === "done" ? "Open Admin → Evals for the scorecard." : (job.error ?? "Something went wrong"),
      url: "/admin",
    });
    return;
  }
  if (job.kind !== "research") return;
  if (outcome === "done") {
    const sources = Array.isArray(job.result?.sources) ? job.result.sources.length : 0;
    await notifyUser(db, job.userId, {
      title: "📚 Research ready",
      body: `${String(job.result?.title ?? job.title)} — ${sources} sources`,
      url: `/research/${job.id}`,
    });
  } else {
    await notifyUser(db, job.userId, { title: "Research couldn't finish", body: job.error ?? job.title, url: `/research/${job.id}` });
  }
}

const g = globalThis as unknown as { __sahuJobs?: JobRunner };

/** Extra handlers registered by later phases (scheduled tasks…). */
export const JOB_HANDLERS: Record<string, JobHandler> = { research, scheduled, eval: runEvalJob };

export function getJobRunner(): JobRunner {
  g.__sahuJobs ??= new JobRunner({
    db: getDb,
    handlers: JOB_HANDLERS,
    onFinished,
    logError: (err) => console.error("[jobs]", err),
  });
  return g.__sahuJobs;
}
