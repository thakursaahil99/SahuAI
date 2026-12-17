import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signup } from "@/lib/auth/service";
import { createConversation, insertMessage, listConversations } from "@/lib/conversations/repo";
import type { Db } from "@/lib/db/types";
import { addMemory, listMemories } from "@/lib/memory/repo";
import { prepareMemories } from "@/lib/memory/turn";
import { createTestDb } from "@/test/pglite";
import { deleteAccount, exportAccount, resolveSettings, updateAccount } from "./service";

const PW = "pakka-password-1";

describe("account service (real Postgres via PGlite)", () => {
  let db: Db;
  let close: () => Promise<void>;
  let admin: string;
  let asha: string;
  let ravi: string;

  beforeAll(async () => {
    ({ db, close } = await createTestDb());
    // First signup becomes admin.
    admin = (await signup(db, { name: "Sahil", email: "sahil@example.com", password: PW }, { mode: "open" })).user.id;
    asha = (await signup(db, { name: "Asha", email: "asha@example.com", password: PW }, { mode: "open" })).user.id;
    ravi = (await signup(db, { name: "Ravi", email: "ravi@example.com", password: PW }, { mode: "open" })).user.id;
  });
  afterAll(async () => close());

  it("fills settings defaults and merges partial updates", async () => {
    expect(resolveSettings({})).toEqual({ theme: "dark", searchMode: "auto", memory: true, trainingConsent: false, autoMemory: false });
    await updateAccount(db, asha, { settings: { theme: "amoled" } });
    const u = await updateAccount(db, asha, { name: "Asha Rani", settings: { memory: false } });
    expect(u?.name).toBe("Asha Rani");
    expect(resolveSettings(u?.settings)).toMatchObject({ theme: "amoled", memory: false });
  });

  it("memory off: 'yaad rakhna' is not stored and nothing is injected", async () => {
    const user = { id: asha, settings: { memory: false } };
    expect(await prepareMemories(db, user, "yaad rakhna ki main teacher hoon")).toEqual([]);
    expect(await listMemories(db, asha)).toEqual([]);
  });

  it("memory on: 'yaad rakhna' is stored and returned for the prompt", async () => {
    const user = { id: ravi, settings: {} };
    expect(await prepareMemories(db, user, "yaad rakhna ki mujhe chhote jawab pasand hain")).toEqual([
      "mujhe chhote jawab pasand hain",
    ]);
    expect(await prepareMemories(db, user, "Aaj mausam kaisa hai?")).toEqual(["mujhe chhote jawab pasand hain"]);
  });

  it("exports only the user's own data, without secrets", async () => {
    const c = await createConversation(db, ravi, { title: "Cricket", model: "qwen3:4b" });
    await insertMessage(db, { conversationId: c.id, role: "user", content: "Kohli ke runs?" });
    await createConversation(db, asha, { title: "Asha ki chat", model: "qwen3:4b" });

    const data = await exportAccount(db, ravi);
    expect(data?.account.email).toBe("ravi@example.com");
    expect(data?.conversations.map((x) => x.title)).toEqual(["Cricket"]);
    expect(data?.conversations[0]?.messages[0]?.content).toBe("Kohli ke runs?");
    expect(data?.memories.map((m) => m.content)).toEqual(["mujhe chhote jawab pasand hain"]);
    const json = JSON.stringify(data);
    expect(json).not.toContain("passwordHash");
    expect(json).not.toContain("$argon2");
    expect(json).not.toContain("Asha ki chat");
  });

  it("deletes an account and all its data, only with the right password", async () => {
    await addMemory(db, ravi, "ek aur baat");
    expect(await deleteAccount(db, ravi, "galat-password")).toBe("wrong_password");
    expect(await deleteAccount(db, ravi, PW)).toBe("deleted");
    expect(await exportAccount(db, ravi)).toBeNull();
    expect(await listMemories(db, ravi)).toEqual([]);
    expect(await listConversations(db, ravi)).toEqual([]);
    // Other users untouched.
    expect((await listConversations(db, asha)).map((c) => c.title)).toEqual(["Asha ki chat"]);
  });

  it("won't delete the last admin", async () => {
    expect(await deleteAccount(db, admin, PW)).toBe("last_admin");
    expect(await exportAccount(db, admin)).not.toBeNull();
  });
});
