import { getJobRunner } from "./index";

/** Server start: run jobs that were queued or interrupted by a restart. */
export async function startJobs(): Promise<void> {
  const n = await getJobRunner().resume();
  if (n) console.log(`[jobs] resumed ${n} background job(s)`);
}
