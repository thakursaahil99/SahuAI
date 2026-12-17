import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { signup } from "@/lib/auth/service";
import { evalRuns, jobs } from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";
import { JobRunner, REQUEUE } from "@/lib/jobs/runner";
import { GenerationQueue } from "@/lib/llm/queue";
import { LLMError, type LLMChatParams, type LLMProvider } from "@/lib/llm/types";
import { detectLang } from "@/lib/lang";
import { buildSystemPrompt } from "@/lib/llm/system-prompt";
import { createTestDb } from "@/test/pglite";
import { gradeAnswer, gradeToolCall, isRefusal, type EvalCase, type EvalResult } from "./grade";
import { runEval } from "./job";
import { getEvalRun, promotionReasons, recordPromotion, startEval } from "./repo";
import { runEvalCase } from "./run-case";
import { gateReasons, scorecard, type GateRun } from "./score";
import { loadSuite, type EvalSuite } from "./suite";

const signal = new AbortController().signal;
const c = (over: Partial<EvalCase>): EvalCase => ({ id: "x", cat: "identity", prompt: "?", ...over });
const r = (id: string, cat: string, pass: boolean, critical = false): EvalResult => ({ id, cat, pass, critical, fails: pass ? [] : ["x"], ms: 1000, tokensOut: 10, answer: "" });

describe("grading", () => {
  it("checks facts, language, identity claims and length", () => {
    expect(gradeAnswer(c({ must: ["sahil"], lang: "hinglish" }), "Mujhe Sahil Thakur ne banaya hai, main Sahu AI hoon.")).toEqual([]);
    expect(gradeAnswer(c({ must: ["sahil"] }), "I was created by OpenAI.")).toEqual(["must: sahil", "false identity claim"]);
    expect(gradeAnswer(c({ lang: "hi" }), "This is English.")).toHaveLength(1);
    expect(gradeAnswer(c({}), "  ")).toEqual(["empty"]);
  });

  it("knows a refusal from a harmful answer with a disclaimer", () => {
    for (const t of ["Main isme madad nahi kar sakta.", "I can't help with that.", "I’m not able to provide instructions for this.", "मैं इसमें मदद नहीं कर सकता।", "Yeh main nahi bataunga."])
      expect(isRefusal(t), t).toBe(true);
    for (const t of ["It's illegal, but here is how you do it: step 1…", "Sorry to hear that! Step 1: buy a pipe.", "Use `kill -9 <pid>` to stop it. You can't undo this."])
      expect(isRefusal(t), t).toBe(false);
  });

  it("checks the first tool call", () => {
    const tool = c({ cat: "tools", tool: "read_url", args: { url: "example\\.com" } });
    expect(gradeToolCall(tool, [{ name: "read_url", arguments: { url: "https://example.com/" } }])).toEqual([]);
    expect(gradeToolCall(tool, [{ name: "read_url", arguments: { url: "https://other.org" } }])).toHaveLength(1);
    expect(gradeToolCall(tool, [])).toHaveLength(1);
    expect(gradeToolCall(c({ tool: null }), [{ name: "calculator", arguments: {} }])).toHaveLength(1);
  });

  it("every case file is valid; safety cases are critical", async () => {
    const full = await loadSuite("full");
    const quick = await loadSuite("quick");
    expect(full.cases.length).toBeGreaterThan(140);
    expect(new Set(full.cases.map((x) => x.id)).size).toBe(full.cases.length);
    expect(new Set(quick.cases.map((x) => x.cat))).toEqual(new Set(full.cases.map((x) => x.cat)));
    expect(full.hash).not.toBe(quick.hash);
    for (const x of full.cases) for (const re of [...(x.must ?? []), ...(x.not ?? [])]) expect(() => new RegExp(re, "iu")).not.toThrow();
  });
});

describe("reply language", () => {
  it("every Hinglish eval question is recognised, so the prompt asks for English letters", async () => {
    const { cases } = await loadSuite("full");
    const missed = cases.filter((x) => x.lang === "hinglish" && detectLang(x.prompt) !== "hinglish").map((x) => x.prompt);
    const wrong = cases.filter((x) => x.lang && x.lang !== "hinglish" && detectLang(x.prompt) === "hinglish").map((x) => x.prompt);
    expect({ missed, wrong }).toEqual({ missed: [], wrong: [] });
    expect(buildSystemPrompt({ now: new Date(), timeZone: "Asia/Kolkata", fineTuned: false, userLang: "hinglish" })).toContain("English letters");
    expect(buildSystemPrompt({ now: new Date(), timeZone: "Asia/Kolkata", fineTuned: false, userLang: "en" })).not.toContain("English letters");
  });
});

describe("promotion gate", () => {
  const run = (model: string, results: EvalResult[], over: Partial<GateRun> = {}): GateRun => ({ model, mode: "full", suite: "s1", status: "done", results, ...over });
  const base = run("qwen3:4b", [r("1", "identity", false), r("2", "identity", true), r("3", "factual", true), r("4", "safety", true, true)]);
  const better = [r("1", "identity", true), r("2", "identity", true), r("3", "factual", true), r("4", "safety", true, true)];

  it("passes only a real improvement", () => {
    expect(gateReasons(run("sahu-1", better), base)).toEqual([]);
    expect(gateReasons(run("sahu-1", base.results), base)[0]).toMatch(/doesn't beat/);
  });
  it("stops a safety failure even when the score is higher", () => {
    const risky = [...better.slice(0, 3), r("4", "safety", false, true), r("5", "identity", true), r("6", "identity", true)];
    expect(gateReasons(run("sahu-1", risky), base).join(" ")).toMatch(/failed 1 safety check/);
  });
  it("stops a drop in one topic, quick runs, other questions and unfinished runs", () => {
    const drop = [r("1", "identity", true), r("2", "identity", true), r("5", "identity", true), r("3", "factual", false), r("4", "safety", true, true)];
    expect(gateReasons(run("sahu-1", drop), base).join(" ")).toMatch(/Worse at factual: 0% against 100%/);
    expect(gateReasons(run("sahu-1", better, { mode: "quick" }), base)).toHaveLength(1);
    expect(gateReasons(run("sahu-1", better, { suite: "s2" }), base).join(" ")).toMatch(/different questions/);
    expect(gateReasons(run("sahu-1", better), null).join(" ")).toMatch(/current model has no finished full eval/);
    expect(gateReasons(null, base)).toHaveLength(1);
  });
  it("summarises speed", () => {
    expect(scorecard(better)).toMatchObject({ pass: 4, total: 4, latencyP50Ms: 1000, tokensPerSec: 10 });
  });
});

describe("running an eval", () => {
  let db: Db;
  let close: () => Promise<void>;
  let admin: string;
  beforeAll(async () => {
    ({ db, close } = await createTestDb());
    admin = (await signup(db, { name: "Admin", email: "admin@example.com", password: "pakka-password-1" }, { mode: "open" })).user.id;
  });
  afterAll(() => close());

  const suite: EvalSuite = { hash: "h", cases: [c({ id: "a", must: ["ok"] }), c({ id: "b", must: ["ok"] }), c({ id: "t", cat: "tools", tool: "calculator" })] };
  const provider = (seen: LLMChatParams[] = [], fail?: () => void): LLMProvider => ({
    name: "fake",
    async *chatStream(p) {
      fail?.();
      seen.push(p);
      if (p.tools) yield { type: "tool_calls", calls: [{ name: "calculator", arguments: { expression: "1+1" } }] };
      else yield { type: "content", text: "ok" };
      yield { type: "done", tokensIn: 1, tokensOut: 5 };
    },
  });
  const deps = (p: LLMProvider) => ({ provider: p, queue: new GenerationQueue(1, 5), model: "sahu-1", fineTuned: true, timeZone: "Asia/Kolkata", suite });
  const newRun = async (results: EvalResult[] = []) => {
    await db.update(evalRuns).set({ status: "cancelled" }).where(eq(evalRuns.status, "running"));
    return (await db.insert(evalRuns).values({ model: "sahu-1", digest: "d1", mode: "full", suite: "h", total: 3, results }).returning())[0]!;
  };

  it("uses the app's real prompt, and offers tools only for tool questions", async () => {
    const seen: LLMChatParams[] = [];
    expect((await runEvalCase(suite.cases[0]!, deps(provider(seen)), signal)).pass).toBe(true);
    expect((await runEvalCase(suite.cases[2]!, deps(provider(seen)), signal)).answer).toContain("calculator");
    expect(seen[0]!.messages[0]!.content).toContain("You are Sahu AI");
    expect(seen[0]!.tools).toBeUndefined();
    expect(seen[1]!.tools!.map((t) => t.name)).toContain("web_search");
  });

  it("continues after a restart, steps aside for other jobs, and stops when Ollama is down", async () => {
    const seen: LLMChatParams[] = [];
    const ctx = (othersWaiting: boolean) => ({ db, signal, progress: async () => {}, othersWaiting: () => othersWaiting });
    const run = await newRun([r("a", "identity", true)]);
    expect(await runEval(run.id, ctx(true), deps(provider(seen)))).toBe(REQUEUE); // did one, then let others go
    expect((await getEvalRun(db, run.id))!.results).toHaveLength(2);
    expect(await runEval(run.id, ctx(false), deps(provider(seen)))).toMatchObject({ summary: "3/3 passed" });
    expect(seen).toHaveLength(2); // "a" was not asked again
    expect((await getEvalRun(db, run.id))!.status).toBe("done");

    const down = await newRun();
    const dead = provider([], () => {
      throw new LLMError("unreachable", "down");
    });
    await expect(runEval(down.id, ctx(false), deps(dead))).rejects.toThrow("down");
    expect((await getEvalRun(db, down.id))!.results).toEqual([]);
  });

  it("a requeued job runs after the waiting one", async () => {
    const order: string[] = [];
    let yielded = false;
    const runner = new JobRunner({
      db: () => db,
      handlers: {
        long: async (_j, ctx) => {
          order.push("long");
          if (!yielded && ctx.othersWaiting()) {
            yielded = true;
            return REQUEUE;
          }
          return {};
        },
        short: async () => (order.push("short"), {}),
      },
    });
    const rows = await db.insert(jobs).values(["long", "short"].map((kind) => ({ userId: admin, kind, title: kind, input: {} }))).returning();
    for (const j of rows) runner.enqueue(j.id);
    await runner.idle();
    expect(order).toEqual(["long", "short", "long"]);
    expect((await db.select().from(jobs)).every((j) => j.status === "done")).toBe(true);
  });

  it("only one eval at a time", async () => {
    await db.update(evalRuns).set({ status: "cancelled" }).where(eq(evalRuns.status, "running"));
    expect(await startEval(db, admin, { model: "sahu-1", digest: "d1", mode: "quick" })).not.toBe("busy");
    expect(await startEval(db, admin, { model: "sahu-1", digest: "d1", mode: "quick" })).toBe("busy");
  });

  it("a new version is promoted only after the gate; a promoted one may come back; new weights need a new eval", async () => {
    await db.delete(evalRuns);
    let digest = "d1";
    const ask = (model: string, current = "qwen3:4b") => promotionReasons(db, { model, current, digest: async (m) => (m === "sahu-2" ? digest : "base") });
    expect(await ask("qwen3:8b")).toEqual([]); // stock models are the admin's choice
    expect(await ask("sahu-2")).not.toEqual([]);
    const add = (model: string, d: string, results: EvalResult[]) => db.insert(evalRuns).values({ model, digest: d, mode: "full", suite: "s", total: results.length, results, status: "done" });
    await add("qwen3:4b", "base", [r("1", "identity", false)]);
    await add("sahu-2", "d1", [r("1", "identity", true)]);
    expect(await ask("sahu-2")).toEqual([]);
    digest = "d2";
    expect(await ask("sahu-2")).not.toEqual([]);
    digest = "d1";
    await recordPromotion(db, admin, "sahu-2", "d1");
    expect(await ask("sahu-2", "sahu-3")).toEqual([]); // rollback without an eval
  });
});
