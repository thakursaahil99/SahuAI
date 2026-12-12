import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MAX_MEMORIES } from "@sahu/shared";
import { signup } from "@/lib/auth/service";
import type { Db } from "@/lib/db/types";
import { createTestDb } from "@/test/pglite";
import { maskSensitive, parseRememberCommand } from "./extract";
import { addMemory, clearMemories, deleteMemory, listMemories } from "./repo";

describe("parseRememberCommand", () => {
  it.each([
    ["yaad rakhna ki main Mohali mein rehta hoon", "main Mohali mein rehta hoon"],
    ["Yaad rakho: mujhe chhote jawab pasand hain", "mujhe chhote jawab pasand hain"],
    ["please yaad rakh lo ki meri beti ka naam Aanya hai", "meri beti ka naam Aanya hai"],
    ["याद रखना कि मैं शाकाहारी हूँ", "मैं शाकाहारी हूँ"],
    ["Remember that I prefer Python over Java.", "I prefer Python over Java."],
    ["remember: my exam is on 5 March", "my exam is on 5 March"],
    ["Mera favourite colour neela hai, yaad rakhna", "Mera favourite colour neela hai"],
    ["main developer hoon. Ye yaad rakhna!", "main developer hoon"],
    // A question asked right after the fact is for Sahu to answer, not part of the memory.
    ["Remember that I prefer short answers. Who are you?", "I prefer short answers."],
    ["yaad rakhna ki mujhe chai pasand hai. Ab kya piyun?", "mujhe chai pasand hai."],
    ["remember: my exam is on 5 March. It is in Physics.", "my exam is on 5 March. It is in Physics."],
    ["Remember that the price is 3.5 lakh", "the price is 3.5 lakh"],
  ])("extracts the fact from %j", (msg, fact) => {
    expect(parseRememberCommand(msg)).toBe(fact);
  });

  it.each([
    "Tum kaun ho?",
    "Kya tumhe yaad hai maine kal kya poocha tha?",
    "How do I remember things better for exams?",
    "yaad rakhna",
    "Python mein list kaise banate hain",
  ])("ignores ordinary messages: %j", (msg) => {
    expect(parseRememberCommand(msg)).toBeNull();
  });

  it("caps very long facts", () => {
    const fact = parseRememberCommand(`yaad rakhna ${"a".repeat(1000)}`);
    expect(fact!.length).toBeLessThanOrEqual(300);
  });
});

describe("maskSensitive", () => {
  it("hides passwords, PINs and OTPs", () => {
    expect(maskSensitive("mera password hai Sahil@123")).toBe("mera password hai [hidden]");
    expect(maskSensitive("ATM PIN: 4321")).toBe("ATM PIN: [hidden]");
    expect(maskSensitive("पासवर्ड है abc")).toBe("पासवर्ड है [hidden]");
  });

  it("hides card, Aadhaar and phone-length numbers, and PAN", () => {
    expect(maskSensitive("card 4111 1111 1111 1111 hai")).toBe("card [number hidden] hai");
    expect(maskSensitive("aadhaar 1234-5678-9012")).toBe("aadhaar [number hidden]");
    expect(maskSensitive("phone 9876543210")).toBe("phone [number hidden]");
    expect(maskSensitive("PAN ABCDE1234F")).toBe("PAN [ID hidden]");
  });

  it("keeps ordinary facts and short numbers", () => {
    expect(maskSensitive("meri age 29 hai aur exam 5 March ko")).toBe("meri age 29 hai aur exam 5 March ko");
    expect(maskSensitive("I was born in 1997")).toBe("I was born in 1997");
  });
});

describe("memories repo (real Postgres via PGlite)", () => {
  let db: Db;
  let close: () => Promise<void>;
  let asha: string;
  let ravi: string;

  beforeAll(async () => {
    ({ db, close } = await createTestDb());
    asha = (await signup(db, { name: "Asha", email: "asha@example.com", password: "pakka-password-1" }, { mode: "open" })).user.id;
    ravi = (await signup(db, { name: "Ravi", email: "ravi@example.com", password: "pakka-password-1" }, { mode: "open" })).user.id;
  });
  afterAll(async () => close());

  it("adds, masks, dedupes and lists in order", async () => {
    expect((await addMemory(db, asha, "main Mohali mein rehti hoon")).status).toBe("added");
    const masked = await addMemory(db, asha, "mera card 4111111111111111 hai");
    expect(masked.status === "added" && masked.memory.content).toBe("mera card [number hidden] hai");
    expect((await addMemory(db, asha, "Main Mohali mein rehti hoon")).status).toBe("duplicate");
    expect((await addMemory(db, asha, "password: x")).status).toBe("added"); // "password: [hidden]" still has text
    expect((await addMemory(db, asha, "9876543210")).status).toBe("empty");

    const list = await listMemories(db, asha);
    expect(list.map((m) => m.content)).toEqual(["main Mohali mein rehti hoon", "mera card [number hidden] hai", "password: [hidden]"]);
  });

  it("keeps users' memories separate", async () => {
    await addMemory(db, ravi, "Ravi ko cricket pasand hai");
    const ashaList = await listMemories(db, asha);
    const raviList = await listMemories(db, ravi);
    expect(raviList.map((m) => m.content)).toEqual(["Ravi ko cricket pasand hai"]);
    expect(ashaList.some((m) => m.content.includes("cricket"))).toBe(false);

    // Ravi cannot delete Asha's memory, even with its id.
    expect(await deleteMemory(db, ravi, ashaList[0]!.id)).toBe(false);
    expect(await listMemories(db, asha)).toHaveLength(ashaList.length);
    expect(await deleteMemory(db, asha, ashaList[0]!.id)).toBe(true);
  });

  it("enforces the per-user cap and clears everything", async () => {
    await clearMemories(db, asha);
    for (let i = 0; i < MAX_MEMORIES; i++) await addMemory(db, asha, `fact number ${i}`);
    expect((await addMemory(db, asha, "one too many")).status).toBe("full");
    expect(await clearMemories(db, asha)).toBe(MAX_MEMORIES);
    expect(await listMemories(db, asha)).toEqual([]);
    expect(await listMemories(db, ravi)).toHaveLength(1);
  });
});
