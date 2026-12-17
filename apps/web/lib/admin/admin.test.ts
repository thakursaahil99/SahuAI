import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { updateAccount } from "@/lib/account/service";
import { AuthError, login, signup } from "@/lib/auth/service";
import { consumeDailyMessage, createConversation, insertMessage, setFeedback, usageDate } from "@/lib/conversations/repo";
import type { Db } from "@/lib/db/types";
import { createTestDb } from "@/test/pglite";
import { buildExample, exportPreferenceJsonl, exportTrainingJsonl, listFeedback } from "./feedback";
import { createInvites, deleteInvite, generateInviteCode, listInvites } from "./invites";
import { getAppSettings, resetAppSetting, updateAppSettings } from "./settings";
import { fillDays, getOverview, shiftDate } from "./stats";
import { generateTempPassword, listUsers, resetUserPassword, setUserRole } from "./users";

const PW = "pakka-password-1";
const TZ = "Asia/Kolkata";
const ENV_DEFAULTS = { signupMode: "open" as const, chatDailyLimit: 60 };

describe("admin (real Postgres via PGlite)", () => {
  let db: Db;
  let close: () => Promise<void>;
  let admin: string;
  let asha: string; // opted in to training
  let ravi: string; // did not opt in

  beforeAll(async () => {
    ({ db, close } = await createTestDb());
    admin = (await signup(db, { name: "Sahil", email: "sahil@example.com", password: PW }, { mode: "open" })).user.id;
    asha = (await signup(db, { name: "Asha", email: "asha@example.com", password: PW }, { mode: "open" })).user.id;
    ravi = (await signup(db, { name: "Ravi", email: "ravi@example.com", password: PW }, { mode: "open" })).user.id;
    await updateAccount(db, asha, { settings: { trainingConsent: true } });

    // Asha: one liked answer (with a card number to be masked), one disliked.
    const c1 = await createConversation(db, asha, { title: "Python help", model: "qwen3:4b" });
    await insertMessage(db, { conversationId: c1.id, role: "user", content: "How do I reverse a list in Python?" });
    const a1 = await insertMessage(db, {
      conversationId: c1.id,
      role: "assistant",
      content: "Use my_list[::-1] or my_list.reverse().",
      tokensOut: 40,
      latencyMs: 2000,
    });
    await insertMessage(db, { conversationId: c1.id, role: "user", content: "My card is 4111 1111 1111 1111, is that safe to share?" });
    const a2 = await insertMessage(db, {
      conversationId: c1.id,
      role: "assistant",
      content: "Never share card numbers.",
      tokensOut: 20,
      latencyMs: 1000,
    });
    await setFeedback(db, asha, a1.id, 1);
    await setFeedback(db, asha, a2.id, 1);

    const c2 = await createConversation(db, asha, { title: "Bad answer", model: "qwen3:4b" });
    await insertMessage(db, { conversationId: c2.id, role: "user", content: "What is 2+2?" });
    const bad = await insertMessage(db, { conversationId: c2.id, role: "assistant", content: "5", tokensOut: 1, latencyMs: 500 });
    await setFeedback(db, asha, bad.id, -1);

    // Ravi: a liked answer, but no training consent → must never be exported.
    const c3 = await createConversation(db, ravi, { title: "Ravi private", model: "qwen3:4b" });
    await insertMessage(db, { conversationId: c3.id, role: "user", content: "Ravi's private question" });
    const r1 = await insertMessage(db, { conversationId: c3.id, role: "assistant", content: "Ravi's private answer" });
    await setFeedback(db, ravi, r1.id, 1);

    // Usage: Asha chatted today, Ravi yesterday.
    const today = usageDate(new Date(), TZ);
    await consumeDailyMessage(db, asha, today, null);
    await consumeDailyMessage(db, asha, today, null);
    await consumeDailyMessage(db, ravi, shiftDate(today, -1), null);
  });
  afterAll(async () => close());

  describe("settings", () => {
    it("falls back to .env defaults, then uses the admin's saved values", async () => {
      expect(await getAppSettings(db, ENV_DEFAULTS)).toEqual(ENV_DEFAULTS);
      const s = await updateAppSettings(db, admin, { signupMode: "invite", chatDailyLimit: 25 }, ENV_DEFAULTS);
      expect(s).toEqual({ signupMode: "invite", chatDailyLimit: 25 });
      await updateAppSettings(db, admin, { chatDailyLimit: 30 }, ENV_DEFAULTS);
      expect(await getAppSettings(db, ENV_DEFAULTS)).toEqual({ signupMode: "invite", chatDailyLimit: 30 });
      await resetAppSetting(db, "signupMode");
      await resetAppSetting(db, "chatDailyLimit");
      expect(await getAppSettings(db, ENV_DEFAULTS)).toEqual(ENV_DEFAULTS);
    });
  });

  describe("overview", () => {
    it("counts users, messages, feedback and daily activity", async () => {
      const o = await getOverview(db, { timeZone: TZ, days: 7, settings: ENV_DEFAULTS });
      expect(o.totals).toMatchObject({ users: 3, admins: 1, conversations: 3, messages: 8 });
      expect(o.daily).toHaveLength(7);
      expect(o.daily.at(-1)).toMatchObject({ messages: 2, activeUsers: 1 });
      expect(o.daily.at(-2)).toMatchObject({ messages: 1, activeUsers: 1 });
      expect(o.daily[0]).toMatchObject({ messages: 0, activeUsers: 0 });
      expect(o.feedback).toEqual({ up: 3, down: 1, consentingUsers: 1 });
      // 61 tokens over 3.5 s of answers that reported tokens.
      expect(o.performance.answers).toBe(3);
      expect(o.performance.tokensPerSec).toBeCloseTo(17.4, 1);
      expect(o.dbSizeBytes === null || o.dbSizeBytes > 0).toBe(true);
    });

    it("fills missing days with zeros", () => {
      expect(shiftDate("2026-03-01", -1)).toBe("2026-02-28");
      const days = fillDays("2026-12-30", "2027-01-02", new Map([["2027-01-01", { messages: 5, activeUsers: 2 }]]));
      expect(days.map((d) => `${d.date}:${d.messages}`)).toEqual(["2026-12-30:0", "2026-12-31:0", "2027-01-01:5", "2027-01-02:0"]);
    });
  });

  describe("users", () => {
    it("lists everyone with their activity", async () => {
      const list = await listUsers(db);
      const a = list.find((u) => u.id === asha)!;
      expect(a).toMatchObject({ conversations: 2, messages: 2, trainingConsent: true });
      expect(a.lastActive).toBe(usageDate(new Date(), TZ));
      expect(list.find((u) => u.id === ravi)?.trainingConsent).toBe(false);
      expect(JSON.stringify(list)).not.toContain("argon2"); // no password hashes
    });

    it("never demotes the last admin", async () => {
      expect(await setUserRole(db, admin, "user")).toBe("last_admin");
      expect(await setUserRole(db, asha, "admin")).toBe("ok");
      expect(await setUserRole(db, admin, "user")).toBe("ok"); // now there is another admin
      expect(await setUserRole(db, asha, "user")).toBe("last_admin");
      expect(await setUserRole(db, admin, "admin")).toBe("ok");
      expect(await setUserRole(db, asha, "user")).toBe("ok");
      expect(await setUserRole(db, "00000000-0000-0000-0000-000000000000", "admin")).toBe("not_found");
    });

    it("resets a password: the new one works, the old one doesn't", async () => {
      const temp = await resetUserPassword(db, ravi);
      expect(temp).toMatch(/^[A-Za-z2-9]{7}-[A-Za-z2-9]{7}$/);
      await expect(login(db, { email: "ravi@example.com", password: PW })).rejects.toBeInstanceOf(AuthError);
      await expect(login(db, { email: "ravi@example.com", password: temp! })).resolves.toMatchObject({
        user: { id: ravi },
      });
      expect(generateTempPassword()).not.toMatch(/[01lIO]/);
    });
  });

  describe("invites", () => {
    it("creates single-use codes that sign-up accepts once", async () => {
      expect(generateInviteCode()).toMatch(/^SAHU-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
      const [code] = await createInvites(db, admin, { count: 1, expiresInDays: 7 });
      const s = await signup(db, { name: "Neha", email: "neha@example.com", password: PW, inviteCode: code }, { mode: "invite" });
      expect(s.user.email).toBe("neha@example.com");
      await expect(
        signup(db, { name: "Copy", email: "copy@example.com", password: PW, inviteCode: code }, { mode: "invite" }),
      ).rejects.toMatchObject({ code: "invite_invalid" });

      const row = (await listInvites(db)).find((i) => i.code === code);
      expect(row).toMatchObject({ status: "used", usedByEmail: "neha@example.com" });
      expect(await deleteInvite(db, code!)).toBe(false); // used codes are kept
    });

    it("marks expired codes and deletes unused ones", async () => {
      const past = new Date(Date.now() - 10 * 86_400_000);
      const [old] = await createInvites(db, admin, { count: 1, expiresInDays: 1, now: past });
      const [forever] = await createInvites(db, admin, { count: 1, expiresInDays: null });
      const list = await listInvites(db);
      expect(list.find((i) => i.code === old)?.status).toBe("expired");
      expect(list.find((i) => i.code === forever)).toMatchObject({ status: "active", expiresAt: null });
      expect(await deleteInvite(db, forever!)).toBe(true);
      expect((await listInvites(db)).some((i) => i.code === forever)).toBe(false);
    });
  });

  describe("feedback", () => {
    it("lists ratings with the question that was asked", async () => {
      const all = await listFeedback(db, { value: "all", limit: 10 });
      expect(all).toHaveLength(4);
      const down = await listFeedback(db, { value: "down", limit: 10 });
      expect(down).toEqual([expect.objectContaining({ value: -1, question: "What is 2+2?", answer: "5", userEmail: "asha@example.com" })]);
      const up = await listFeedback(db, { value: "up", limit: 10 });
      expect(up.find((f) => f.answer.startsWith("Use my_list"))?.question).toBe("How do I reverse a list in Python?");
    });

    it("exports only opted-in 👍 answers, masked, in the training format", async () => {
      const out = await exportTrainingJsonl(db);
      expect(out.examples).toBe(2);
      expect(out.jsonl).not.toContain("Ravi"); // no consent
      expect(out.jsonl).not.toContain("2+2"); // 👎 is never exported
      expect(out.jsonl).not.toContain("4111 1111"); // masked (ids are random hex, so match the card's format)
      expect(out.jsonl).toContain("[number hidden]");

      const rows = out.jsonl.trim().split("\n").map((l) => JSON.parse(l) as { messages: { role: string; content: string }[]; meta: { source: string } });
      for (const r of rows) {
        // Same rules as training/scripts/validate-data.mjs: starts with user, alternates, ends with assistant.
        r.messages.forEach((m, i) => expect(m.role).toBe(i % 2 === 0 ? "user" : "assistant"));
        expect(r.messages.at(-1)?.role).toBe("assistant");
        expect(r.meta.source).toBe("user_feedback");
      }
      // The second liked answer carries the earlier exchange as context.
      expect(rows.map((r) => r.messages.length).sort()).toEqual([2, 4]);
    });

    it("exports preference pairs from 👎 answers with a better version, opted-in users only", async () => {
      const write = async (user: string, better: string | undefined, docs = false) => {
        const c = await createConversation(db, user, { title: "dpo", model: "qwen3:4b" });
        await insertMessage(db, { conversationId: c.id, role: "user", content: "Capital of Himachal?" });
        const m = await insertMessage(db, {
          conversationId: c.id,
          role: "assistant",
          content: "Manali.",
          ...(docs && { docSources: [{ n: 1, documentId: c.id, filename: "private.pdf", page: null }] }),
        });
        expect(await setFeedback(db, user, m.id, -1, better)).toBe(true);
        return m.id;
      };
      const id = await write(asha, "Shimla. Call me on 98765 43210.");
      await write(asha, undefined); // 👎 without a better version
      await write(asha, "Shimla.", true); // based on a private file
      await write(ravi, "Shimla, says Ravi."); // no consent

      const out = await exportPreferenceJsonl(db);
      expect(out).toMatchObject({ examples: 1, skipped: 1 });
      expect(JSON.parse(out.jsonl)).toMatchObject({
        prompt: [{ role: "user", content: "Capital of Himachal?" }],
        chosen: [{ role: "assistant", content: "Shimla. Call me on [number hidden]." }],
        rejected: [{ role: "assistant", content: "Manali." }],
      });

      // Changing 👎 to 👍 removes the better version.
      await setFeedback(db, asha, id, 1);
      expect((await exportPreferenceJsonl(db)).examples).toBe(0);
      await setFeedback(db, asha, id, 0);
    });

    it("builds examples only from clean alternating turns within the budget", () => {
      const t = (role: "user" | "assistant", content: string) => ({ role, content });
      expect(buildExample([t("user", "q"), t("assistant", "a")], 1)).toHaveLength(2);
      // A missing answer between two questions cuts the context.
      expect(buildExample([t("user", "q1"), t("user", "q2"), t("assistant", "a")], 2)).toEqual([t("user", "q2"), t("assistant", "a")]);
      // No question before the answer → no example.
      expect(buildExample([t("assistant", "hello")], 0)).toBeNull();
      // Long history is trimmed from the oldest side.
      const long = "x".repeat(4000);
      const ex = buildExample([t("user", long), t("assistant", long), t("user", "q"), t("assistant", "a")], 3, 1900);
      expect(ex).toEqual([t("user", "q"), t("assistant", "a")]);
    });
  });
});
