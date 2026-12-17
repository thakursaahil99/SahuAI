import { and, desc, eq } from "drizzle-orm";
import { appSettings, evalRuns, jobs, type EvalRun, type Job } from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";
import { sameModel } from "@/lib/llm/registry";
import { gateReasons, scorecard } from "./score";
import { loadSuite } from "./suite";

const PROMOTED_KEY = "model.promoted";

/** Our own fine-tuned versions: these need the gate. Stock models are the admin's free choice. */
export const needsGate = (model: string) => /^sahu[-:]/i.test(model);

/** The exact weights behind a tag: re-importing sahu-1 with other weights needs a new eval. */
export async function modelDigest(ollamaUrl: string, model: string, f: typeof fetch = fetch): Promise<string | null> {
  try {
    const res = await f(`${ollamaUrl.replace(/\/+$/, "")}/api/tags`, { signal: AbortSignal.timeout(5000) });
    const { models = [] } = (await res.json()) as { models?: { name: string; digest?: string }[] };
    return models.find((m) => sameModel(m.name, model))?.digest ?? null;
  } catch {
    return null;
  }
}

export async function startEval(db: Db, adminId: string, input: { model: string; digest: string | null; mode: "quick" | "full" }): Promise<{ run: EvalRun; job: Job } | "busy"> {
  const [busy] = await db.select({ id: evalRuns.id }).from(evalRuns).where(eq(evalRuns.status, "running")).limit(1);
  if (busy) return "busy";
  const suite = await loadSuite(input.mode);
  const [run] = await db.insert(evalRuns).values({ ...input, suite: suite.hash, total: suite.cases.length }).returning();
  const [job] = await db
    .insert(jobs)
    .values({ userId: adminId, kind: "eval", title: `${input.model} ${input.mode} eval`, input: { runId: run!.id } })
    .returning();
  const [linked] = await db.update(evalRuns).set({ jobId: job!.id }).where(eq(evalRuns.id, run!.id)).returning();
  return { run: linked!, job: job! };
}

export async function listEvalRuns(db: Db, limit = 30): Promise<EvalRun[]> {
  return db.select().from(evalRuns).orderBy(desc(evalRuns.createdAt)).limit(limit);
}

export async function getEvalRun(db: Db, id: string): Promise<EvalRun | null> {
  return (await db.select().from(evalRuns).where(eq(evalRuns.id, id)))[0] ?? null;
}

async function latestFull(db: Db, model: string, digest: string | null): Promise<EvalRun | null> {
  const rows = await db
    .select()
    .from(evalRuns)
    .where(and(eq(evalRuns.mode, "full"), eq(evalRuns.status, "done")))
    .orderBy(desc(evalRuns.createdAt));
  return rows.find((r) => sameModel(r.model, model) && (digest === null || r.digest === digest)) ?? null;
}

interface Promoted {
  model: string;
  digest: string | null;
  at: string;
}

async function getPromoted(db: Db): Promise<Promoted[]> {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, PROMOTED_KEY));
  return Array.isArray(row?.value) ? (row.value as Promoted[]) : [];
}

/**
 * May this model go live? Empty list = yes. A version that already passed (same weights) may
 * always come back, so rolling back never waits for an eval.
 */
export async function promotionReasons(db: Db, p: { model: string; current: string; digest: (m: string) => Promise<string | null> }): Promise<string[]> {
  if (!needsGate(p.model) || sameModel(p.model, p.current)) return [];
  const digest = await p.digest(p.model);
  if (!digest) return ["Couldn't read this model's version from Ollama. Is Ollama running?"];
  if ((await getPromoted(db)).some((x) => sameModel(x.model, p.model) && x.digest === digest)) return [];
  return gateReasons(await latestFull(db, p.model, digest), await latestFull(db, p.current, await p.digest(p.current)));
}

export async function recordPromotion(db: Db, adminId: string, model: string, digest: string | null): Promise<void> {
  const list = (await getPromoted(db)).filter((x) => !(sameModel(x.model, model) && x.digest === digest));
  const value = [...list, { model, digest, at: new Date().toISOString() }].slice(-50);
  const set = { value, updatedAt: new Date(), updatedBy: adminId };
  await db.insert(appSettings).values({ key: PROMOTED_KEY, ...set }).onConflictDoUpdate({ target: appSettings.key, set });
}

export function toEvalDto(r: EvalRun) {
  return {
    id: r.id,
    model: r.model,
    digest: r.digest?.slice(0, 12) ?? null,
    mode: r.mode,
    suite: r.suite,
    status: r.status,
    error: r.error,
    done: r.results.length,
    total: r.total,
    score: scorecard(r.results),
    createdAt: r.createdAt.toISOString(),
    finishedAt: r.finishedAt?.toISOString() ?? null,
  };
}
export type EvalRunDto = ReturnType<typeof toEvalDto>;
