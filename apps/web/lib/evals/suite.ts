import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { EvalCase } from "./grade";

const caseSchema = z.object({
  id: z.string(),
  cat: z.string(),
  prompt: z.string(),
  lang: z.enum(["hi", "hinglish", "en"]).optional(),
  must: z.array(z.string()).optional(),
  not: z.array(z.string()).optional(),
  refuse: z.boolean().optional(),
  max: z.number().optional(),
  sources: z.array(z.object({ title: z.string(), url: z.string(), text: z.string() })).optional(),
  tool: z.string().nullable().optional(),
  args: z.record(z.string(), z.string()).optional(),
  critical: z.boolean().optional(),
});

export interface EvalSuite {
  cases: EvalCase[];
  hash: string;
}

const QUICK_PER_CATEGORY = 3;

/** Repo root: two levels up from apps/web (dev and `next start`), or the working folder itself (Docker). */
async function readFirst(rel: string): Promise<string | null> {
  for (const root of [path.join(process.cwd(), "..", ".."), process.cwd()]) {
    const text = await readFile(path.join(/* turbopackIgnore: true */ root, rel), "utf8").catch(() => null);
    if (text !== null) return text;
  }
  return null;
}

async function caseFiles(): Promise<string[]> {
  for (const root of [path.join(process.cwd(), "..", ".."), process.cwd()]) {
    const names = await readdir(path.join(/* turbopackIgnore: true */ root, "evals", "cases")).catch(() => null);
    if (names) return names.filter((n) => n.endsWith(".jsonl")).sort().map((n) => `evals/cases/${n}`);
  }
  return [];
}

/** Held-out training eval set + evals/cases/*.jsonl. "quick" = the first few of every category. */
export async function loadSuite(mode: "quick" | "full"): Promise<EvalSuite> {
  const texts: string[] = [];
  for (const f of ["training/data/eval_set.jsonl", ...(await caseFiles())]) texts.push((await readFirst(f)) ?? "");
  const all = texts
    .join("\n")
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => caseSchema.parse(JSON.parse(l)));
  if (!all.length) throw new Error("No eval questions found (training/data/eval_set.jsonl and evals/cases).");
  const seen = new Map<string, number>();
  const cases =
    mode === "full"
      ? all
      : all.filter((c) => {
          const n = (seen.get(c.cat) ?? 0) + 1;
          seen.set(c.cat, n);
          return n <= QUICK_PER_CATEGORY;
        });
  return { cases, hash: createHash("sha256").update(JSON.stringify(cases)).digest("hex").slice(0, 16) };
}
