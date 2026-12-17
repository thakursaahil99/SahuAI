import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signup } from "@/lib/auth/service";
import type { Db } from "@/lib/db/types";
import type { EmbeddingProvider } from "@/lib/llm/embeddings";
import { GenerationQueue } from "@/lib/llm/queue";
import type { LLMProvider } from "@/lib/llm/types";
import { createTestDb } from "@/test/pglite";
import { extractAndSaveMemories, looksPersonal, parseFacts } from "./auto";
import { pickRelevantMemories } from "./recall";
import { addMemory, listMemories, toMemoryItem, updateMemory } from "./repo";
import { prepareMemories } from "./turn";

/** Fake 768-d embedder: topic words light up fixed dimensions, so related texts are close. */
const TOPICS = ["tea", "chai", "code", "python", "shimla", "teacher", "short", "cricket"];
const fakeEmbedder: EmbeddingProvider = {
  async embed(texts) {
    return texts.map((t) => {
      const v = new Array<number>(768).fill(0.001);
      TOPICS.forEach((w, i) => {
        if (t.toLowerCase().includes(w)) v[i] = 1;
      });
      if (/tea|chai/i.test(t)) v[0] = v[1] = 1;
      return v;
    });
  },
};

describe("looksPersonal / parseFacts", () => {
  it("only first-person messages are worth a model call", () => {
    expect(looksPersonal("I'm a school teacher in Shimla and I love cricket")).toBe(true);
    expect(looksPersonal("Main Mohali mein developer hoon")).toBe(true);
    expect(looksPersonal("मैं शिमला में रहता हूँ और चाय पसंद है")).toBe(true);
    expect(looksPersonal("What is the capital of France?")).toBe(false);
    expect(looksPersonal("hi")).toBe(false);
    expect(looksPersonal("yaad rakhna ki mujhe chai pasand hai")).toBe(false); // the explicit path saves it
  });
  it("keeps at most 2 clean facts and drops sensitive ones", () => {
    expect(
      parseFacts('{"facts":["Is a teacher in Shimla.","Has diabetes and takes medicine.","Prefers short answers.","Likes cricket."]}'),
    ).toEqual(["Is a teacher in Shimla.", "Prefers short answers."]);
    expect(parseFacts('{"facts":["Salary is 50k a month."]}')).toEqual([]);
    expect(parseFacts("not json")).toEqual([]);
  });
});

describe("long-term memory (DB)", () => {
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

  it("auto-extracts facts, masks, skips near-duplicates, tags them auto", async () => {
    const provider: LLMProvider = {
      name: "fake",
      async *chatStream(p) {
        expect(p.format).toBe("json");
        yield { type: "content", text: '{"facts":["Is a school teacher in Shimla.","Loves masala chai."]}' };
        yield { type: "done", tokensIn: 1, tokensOut: 1 };
      },
    };
    await addMemory(db, asha, "Drinks a lot of chai and tea", { embedding: (await fakeEmbedder.embed(["chai tea"], "document"))[0] });
    const saved = await extractAndSaveMemories(
      db,
      { provider, queue: new GenerationQueue(1, 5), model: "m", embedder: fakeEmbedder },
      asha,
      "I'm a school teacher in Shimla and I love masala chai",
    );
    expect(saved).toEqual(["Is a school teacher in Shimla."]); // the chai fact is a near-duplicate
    const rows = await listMemories(db, asha);
    expect(rows.map((r) => toMemoryItem(r).source)).toEqual(["manual", "auto"]);
    expect(await listMemories(db, ravi)).toHaveLength(0);
  });

  it("never throws when the model fails", async () => {
    const broken: LLMProvider = {
      name: "x",
      // eslint-disable-next-line require-yield
      async *chatStream() {
        throw new Error("ollama down");
      },
    };
    expect(await extractAndSaveMemories(db, { provider: broken, queue: new GenerationQueue(1, 5), model: "m", embedder: fakeEmbedder }, asha, "I like python")).toEqual([]);
  });

  it("edits a fact (owner only), masking secrets, and clears its vector", async () => {
    const [first] = await listMemories(db, asha);
    expect(await updateMemory(db, ravi, first!.id, "hacked")).toBeNull();
    const row = await updateMemory(db, asha, first!.id, "My PIN is 4321 and I drink chai");
    expect(row).not.toBe("empty");
    expect(row && row !== "empty" && row.content).toBe("My PIN is [hidden] and I drink chai");
    expect(row && row !== "empty" && row.embedding).toBeNull();
    expect(await updateMemory(db, asha, first!.id, "4111 1111 1111 1111")).toBe("empty");
  });

  it("with many facts, recalls only the relevant ones (+ the newest)", async () => {
    for (const f of ["Writes Python code daily", "Plays cricket on Sundays", "Prefers short answers", "Lives near Mall Road", "Has a cat", "Likes rain", "Studies at night", "Owns a scooter"]) {
      await addMemory(db, ravi, f);
    }
    const all = await listMemories(db, ravi);
    expect(all.length).toBe(8);
    expect(await pickRelevantMemories(db, fakeEmbedder, ravi, all, "python help")).toHaveLength(8); // ≤ limit: all
    await addMemory(db, ravi, "Supports a cricket club");
    const nine = await listMemories(db, ravi);
    const picked = await pickRelevantMemories(db, fakeEmbedder, ravi, nine, "python bug in my code", 3);
    expect(picked.map((m) => m.content)).toContain("Writes Python code daily");
    expect(picked.map((m) => m.content)).toContain("Supports a cricket club"); // newest always kept
    expect(picked).toHaveLength(3);
    // vectors were stored for next time
    expect((await listMemories(db, ravi)).every((m) => m.embedding)).toBe(true);
  });

  it("embedding failure → newest facts; memory off → nothing", async () => {
    const down: EmbeddingProvider = {
      embed: async () => {
        throw new Error("down");
      },
    };
    const nine = await listMemories(db, ravi);
    expect((await pickRelevantMemories(db, down, ravi, nine, "x", 2)).map((m) => m.content)).toEqual(nine.slice(-2).map((m) => m.content));
    expect(await prepareMemories(db, { id: ravi, settings: { memory: false } }, "hi", { embedder: fakeEmbedder, query: "hi" })).toEqual([]);
  });
});
