import { getDb } from "@/lib/db/client";
import { installGuardLog } from "@/lib/guard/log";
import { claimDueSchedules } from "@/lib/schedules/repo";
import { getJobRunner } from "./index";

const g = globalThis as unknown as { __sahuScheduler?: ReturnType<typeof setInterval> };

/** Server start: run jobs that were queued or interrupted by a restart, then check scheduled tasks every minute. */
export async function startJobs(): Promise<void> {
  installGuardLog(getDb);
  const runner = getJobRunner();
  const n = await runner.resume();
  if (n) console.log(`[jobs] resumed ${n} background job(s)`);

  const tick = async () => {
    try {
      for (const job of await claimDueSchedules(getDb())) runner.enqueue(job.id);
    } catch (err) {
      console.error("[schedules] tick failed:", err instanceof Error ? err.message : err);
    }
  };
  if (!g.__sahuScheduler) {
    g.__sahuScheduler = setInterval(() => void tick(), 60_000);
    g.__sahuScheduler.unref?.();
    void tick();
  }
}
