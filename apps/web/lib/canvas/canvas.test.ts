import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signup } from "@/lib/auth/service";
import type { Db } from "@/lib/db/types";
import { GenerationQueue } from "@/lib/llm/queue";
import type { LLMChatParams, LLMProvider } from "@/lib/llm/types";
import { createTestDb } from "@/test/pglite";
import { CanvasAiError, cleanModelText, MAX_AI_CHARS, runCanvasAi } from "./ai";
import { diffLines, diffStats } from "./diff";
import { addCanvasVersion, createCanvas, deleteCanvas, getCanvas, guessKind, toCanvasDto } from "./repo";

describe("diffLines", () => {
  it("marks added, removed and unchanged lines", () => {
    const d = diffLines("a\nb\nc\nd", "a\nB\nc\nd\ne");
    expect(d).toEqual([
      { kind: "same", text: "a" },
      { kind: "del", text: "b" },
      { kind: "add", text: "B" },
      { kind: "same", text: "c" },
      { kind: "same", text: "d" },
      { kind: "add", text: "e" },
    ]);
    expect(diffStats(d)).toEqual({ added: 2, removed: 1 });
    expect(diffLines("same", "same")).toEqual([{ kind: "same", text: "same" }]);
  });
});

describe("canvas AI", () => {
  const signal = new AbortController().signal;
  const fake = (reply: string, seen: LLMChatParams[] = []): { provider: LLMProvider; queue: GenerationQueue; model: string } => ({
    provider: {
      name: "fake",
      async *chatStream(p) {
        seen.push(p);
        yield { type: "content", text: reply };
        yield { type: "done", tokensIn: 1, tokensOut: 1 };
      },
    },
    queue: new GenerationQueue(1, 5),
    model: "m",
  });

  it("cleans fences and lead-ins", () => {
    expect(cleanModelText("```js\nconst a = 1;\n```")).toBe("const a = 1;");
    expect(cleanModelText("Here is the updated text:\nHello")).toBe("Hello");
  });

  it("edits the whole canvas from an instruction", async () => {
    const seen: LLMChatParams[] = [];
    const r = await runCanvasAi({ content: "hey bro send the file", kind: "doc", instruction: "isko formal bana do" }, fake("Dear Sir, please send the file.", seen), signal);
    expect(r).toEqual({ type: "edit", content: "Dear Sir, please send the file.", note: "isko formal bana do" });
    expect(seen[0]!.messages[1]!.content).toContain("hey bro send the file");
  });

  it("replaces only the selected part", async () => {
    const content = "line one\nfunction add(a,b){ return a-b }\nline three";
    const start = content.indexOf("function");
    const end = content.indexOf("\nline three");
    const r = await runCanvasAi({ content, kind: "code", language: "js", action: "fix", selection: { start, end } }, fake("function add(a,b){ return a+b }"), signal);
    expect(r).toEqual({ type: "edit", content: "line one\nfunction add(a,b){ return a+b }\nline three", note: "Fix (selection)" });
  });

  it("explain returns text, not a version; and refuses without a selection", async () => {
    const r = await runCanvasAi({ content: "x = 1", kind: "code", action: "explain", selection: { start: 0, end: 5 } }, fake("It sets x to 1."), signal);
    expect(r).toEqual({ type: "explain", text: "It sets x to 1." });
    await expect(runCanvasAi({ content: "x", kind: "doc", action: "explain" }, fake("."), signal)).rejects.toBeInstanceOf(CanvasAiError);
  });

  it("asks for a selection when the canvas is too long for the context window", async () => {
    await expect(runCanvasAi({ content: "a".repeat(MAX_AI_CHARS + 1), kind: "doc", instruction: "shorter" }, fake("."), signal)).rejects.toThrow(/select the part/);
  });
});

describe("canvas repo", () => {
  let db: Db;
  let close: () => Promise<void>;
  let asha: string;
  let ravi: string;
  beforeAll(async () => {
    ({ db, close } = await createTestDb());
    asha = (await signup(db, { name: "Asha", email: "asha@example.com", password: "pakka-password-1" }, { mode: "open" })).user.id;
    ravi = (await signup(db, { name: "Ravi", email: "ravi@example.com", password: "pakka-password-1" }, { mode: "open" })).user.id;
  });
  afterAll(() => close());

  it("guesses the kind", () => {
    expect(guessKind("<!DOCTYPE html><html></html>")).toBe("html");
    expect(guessKind("print(1)", "python")).toBe("code");
    expect(guessKind("# Notes\n- a")).toBe("doc");
  });

  it("keeps versions, skips unchanged saves, and is private to its owner", async () => {
    const c = await createCanvas(db, asha, { title: "Letter", kind: "doc", content: "v1" });
    expect(await addCanvasVersion(db, c.id, { content: "v1", author: "user" })).toBeNull();
    await addCanvasVersion(db, c.id, { content: "v2", author: "ai", note: "formal" });
    const found = await getCanvas(db, asha, c.id);
    const dto = toCanvasDto(found!.canvas, found!.versions);
    expect(dto.versions.map((v) => [v.n, v.content, v.author])).toEqual([
      [1, "v1", "user"],
      [2, "v2", "ai"],
    ]);
    expect(await getCanvas(db, ravi, c.id)).toBeNull();
    expect(await deleteCanvas(db, ravi, c.id)).toBe(false);
    expect(await deleteCanvas(db, asha, c.id)).toBe(true);
  });
});
