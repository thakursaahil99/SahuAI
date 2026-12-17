import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signup } from "@/lib/auth/service";
import type { Db } from "@/lib/db/types";
import { createTestDb } from "@/test/pglite";
import {
  addDailyTokens,
  consumeDailyMessage,
  createConversation,
  escapeLike,
  getConversation,
  insertMessage,
  listConversations,
  listMessages,
  renameConversation,
  rewindToLastUserMessage,
  setFeedback,
  softDeleteConversation,
  usageDate,
} from "./repo";
import { toStoredMessage } from "./repo";

/**
 * Phase 2 acceptance: "Two users can't see each other's chats".
 * Runs against real Postgres (PGlite) with our real migrations.
 */
describe("conversations repo (real Postgres via PGlite)", () => {
  let db: Db;
  let close: () => Promise<void>;
  let asha: string;
  let ravi: string;

  beforeAll(async () => {
    ({ db, close } = await createTestDb());
    const pw = "pakka-password-1";
    asha = (await signup(db, { name: "Asha", email: "asha@example.com", password: pw }, { mode: "open" })).user.id;
    ravi = (await signup(db, { name: "Ravi", email: "ravi@example.com", password: pw }, { mode: "open" })).user.id;
  });
  afterAll(async () => {
    await close();
  });

  const tick = () => new Promise((r) => setTimeout(r, 5)); // distinct created_at values

  it("saves agent steps, and drops NUL characters Postgres can't store (answer isn't lost)", async () => {
    const c = await createConversation(db, asha, { title: "agent", model: "qwen3:4b" });
    const m = await insertMessage(db, {
      conversationId: c.id,
      role: "assistant",
      content: "ok\u0000",
      agentSteps: [
        { n: 1, tool: "run_python", label: "Ran Python", status: "done", files: [{ name: "x.txt", mime: "text/plain", content: "a\u0000b" }] },
      ],
    });
    const stored = toStoredMessage(m);
    expect(stored.content).toBe("ok");
    expect(stored.agentSteps[0]!.files![0]!.content).toBe("ab");
  });

  it("isolates users: no listing, reading, renaming, deleting or feedback across accounts", async () => {
    const c = await createConversation(db, asha, { title: "Asha ki secret chat", model: "qwen3:4b" });
    await insertMessage(db, { conversationId: c.id, role: "user", content: "mera PIN 1234 hai" });
    await tick();
    const answer = await insertMessage(db, { conversationId: c.id, role: "assistant", content: "theek hai" });

    // Owner sees it.
    expect((await listConversations(db, asha)).map((x) => x.id)).toContain(c.id);
    expect(await listMessages(db, asha, c.id)).toHaveLength(2);

    // The other user sees nothing — even with the exact id.
    expect(await listConversations(db, ravi)).toEqual([]);
    expect(await listConversations(db, ravi, { q: "PIN" })).toEqual([]);
    expect(await getConversation(db, ravi, c.id)).toBeNull();
    expect(await listMessages(db, ravi, c.id)).toEqual([]);
    expect(await renameConversation(db, ravi, c.id, "hacked")).toBe(false);
    expect(await softDeleteConversation(db, ravi, c.id)).toBe(false);
    expect(await setFeedback(db, ravi, answer.id, -1)).toBe(false);

    // …and nothing changed for the owner.
    const still = await getConversation(db, asha, c.id);
    expect(still?.title).toBe("Asha ki secret chat");
    expect(still?.deletedAt).toBeNull();
    expect((await listMessages(db, asha, c.id))[1]?.feedback).toBeNull();
  });

  it("lists newest first and searches titles + message text literally", async () => {
    const a = await createConversation(db, ravi, { title: "Python help", model: "m" });
    await tick();
    const b = await createConversation(db, ravi, { title: "Khana recipe", model: "m" });
    await insertMessage(db, { conversationId: b.id, role: "user", content: "paneer 100% fresh chahiye" });

    const list = await listConversations(db, ravi);
    expect(list.map((x) => x.title)).toEqual(["Khana recipe", "Python help"]); // b touched last

    expect((await listConversations(db, ravi, { q: "python" })).map((x) => x.id)).toEqual([a.id]);
    expect((await listConversations(db, ravi, { q: "PANEER" })).map((x) => x.id)).toEqual([b.id]);
    // "%" must not act as a wildcard.
    expect((await listConversations(db, ravi, { q: "100%" })).map((x) => x.id)).toEqual([b.id]);
    expect(await listConversations(db, ravi, { q: "%" })).toHaveLength(1);
    expect(escapeLike("a%b_c\\")).toBe("a\\%b\\_c\\\\");
  });

  it("soft delete hides the chat everywhere", async () => {
    const c = await createConversation(db, ravi, { title: "Delete me", model: "m" });
    expect(await softDeleteConversation(db, ravi, c.id)).toBe(true);
    expect(await getConversation(db, ravi, c.id)).toBeNull();
    expect((await listConversations(db, ravi)).map((x) => x.id)).not.toContain(c.id);
    expect(await softDeleteConversation(db, ravi, c.id)).toBe(false);
  });

  it("rewind for regenerate/edit drops everything after the last user message", async () => {
    const c = await createConversation(db, asha, { title: "t", model: "m" });
    const add = async (role: "user" | "assistant", content: string) => {
      await tick();
      return insertMessage(db, { conversationId: c.id, role, content });
    };
    await add("user", "q1");
    await add("assistant", "a1");
    const q2 = await add("user", "q2");
    await add("assistant", "a2 (bad answer)");

    const regen = await rewindToLastUserMessage(db, c.id);
    expect(regen?.id).toBe(q2.id);
    expect((await listMessages(db, asha, c.id)).map((m) => m.content)).toEqual(["q1", "a1", "q2"]);

    await tick();
    const edited = await rewindToLastUserMessage(db, c.id, "q2 (edited)");
    expect(edited?.id).toBe(q2.id);
    expect((await listMessages(db, asha, c.id)).map((m) => m.content)).toEqual(["q1", "a1", "q2 (edited)"]);
  });

  it("feedback: set, flip, clear — only on answers", async () => {
    const c = await createConversation(db, asha, { title: "fb", model: "m" });
    const q = await insertMessage(db, { conversationId: c.id, role: "user", content: "q" });
    await tick();
    const a = await insertMessage(db, { conversationId: c.id, role: "assistant", content: "a" });

    expect(await setFeedback(db, asha, a.id, 1)).toBe(true);
    expect((await listMessages(db, asha, c.id))[1]?.feedback).toBe(1);
    expect(await setFeedback(db, asha, a.id, -1)).toBe(true);
    expect((await listMessages(db, asha, c.id))[1]?.feedback).toBe(-1);
    expect(await setFeedback(db, asha, a.id, 0)).toBe(true);
    expect((await listMessages(db, asha, c.id))[1]?.feedback).toBeNull();
    expect(await setFeedback(db, asha, q.id, 1)).toBe(false); // user messages can't be rated
  });

  it("daily quota: counts atomically and stops at the limit", async () => {
    const day = "2026-12-11";
    expect(await consumeDailyMessage(db, asha, day, 3)).toBe(1);
    expect(await consumeDailyMessage(db, asha, day, 3)).toBe(2);
    expect(await consumeDailyMessage(db, asha, day, 3)).toBe(3);
    expect(await consumeDailyMessage(db, asha, day, 3)).toBeNull(); // limit hit, not incremented
    expect(await consumeDailyMessage(db, asha, "2026-12-12", 3)).toBe(1); // new day, fresh quota
    expect(await consumeDailyMessage(db, ravi, day, 3)).toBe(1); // per user
    expect(await consumeDailyMessage(db, asha, day, null)).toBe(4); // admins: unlimited

    // Parallel requests can't sneak past the limit.
    const results = await Promise.all(Array.from({ length: 6 }, () => consumeDailyMessage(db, ravi, "2026-12-20", 2)));
    expect(results.filter((r) => r !== null)).toHaveLength(2);

    await addDailyTokens(db, asha, day, 150);
  });

  it("usage date follows the app timezone (resets at local midnight)", () => {
    // 20:00 UTC on 11 Dec = 01:30 on 12 Dec in India.
    expect(usageDate(new Date("2026-12-11T20:00:00Z"), "Asia/Kolkata")).toBe("2026-12-12");
    expect(usageDate(new Date("2026-12-11T20:00:00Z"), "UTC")).toBe("2026-12-11");
  });
});
