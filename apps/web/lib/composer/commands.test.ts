import { describe, expect, it } from "vitest";
import { menuAt, menuItems, parseTranslate, planSend, resolveMentions, type MentionSources } from "./commands";

const sources: MentionSources = {
  documents: [
    { id: "d1", filename: "plan.pdf" },
    { id: "d2", filename: "plan.pdf.txt" },
    { id: "d3", filename: "Leave policy 2026.docx" },
  ],
  agents: [{ id: "a1", name: "Exam Tutor", emoji: "🎓" }],
};
const ctx = { agent: true, search: true, imageGen: false, hasAttachments: false, hasMessages: false };
const plan = (t: string, over = {}) => planSend(t, sources, { ...ctx, ...over });

describe("menu", () => {
  it("opens on / at the start and on @ anywhere, not inside emails or paths", () => {
    expect(menuAt("/tra", 4)).toMatchObject({ kind: "command", query: "tra", start: 0, end: 4 });
    expect(menuAt("compare @pl", 11)).toMatchObject({ kind: "mention", query: "pl", start: 8 });
    expect(menuAt("what is a/b", 11)).toBeNull();
    expect(menuAt("mail me@exa", 11)).toBeNull();
    expect(menuAt("/translate hello", 16)).toBeNull();
    expect(menuAt("", 0)).toBeNull();
  });
  it("offers only what this server can do", () => {
    const at = (t: string) => menuItems(menuAt(t, t.length)!, sources, ctx).map((i) => i.label);
    expect(at("/")).toEqual(["/research", "/code", "/translate", "/summarize", "/agent"]);
    expect(at("@")).toEqual(["@web", "@Exam Tutor", "@plan.pdf", "@plan.pdf.txt", "@Leave policy 2026.docx"]);
    expect(at("@policy")).toEqual(["@Leave policy 2026.docx"]);
  });
});

describe("mentions", () => {
  it("finds documents (longest name first), agents and @web", () => {
    expect(resolveMentions("Check @plan.pdf.txt please", sources).documentIds).toEqual(["d2"]);
    expect(resolveMentions("@leave policy 2026.docx mein kya likha hai @web", sources)).toEqual({ text: "@leave policy 2026.docx mein kya likha hai", web: true, agentId: null, documentIds: ["d3"] });
    expect(resolveMentions("mail me@web.com about @website", sources).web).toBe(false);
  });
  it("an agent opens its own chat with the question", () => {
    expect(plan("@Exam Tutor quiz me on history")).toEqual({ type: "open", href: "/chat?agent=a1", prompt: "quiz me on history" });
    expect(plan("@Exam Tutor").type).toBe("error");
  });
});

describe("commands", () => {
  it("leaves normal messages and unknown commands alone", () => {
    expect(plan("hello")).toMatchObject({ type: "chat", text: "hello", documentIds: [] });
    expect(plan("/etc/hosts kya hai?")).toMatchObject({ type: "chat", text: "/etc/hosts kya hai?" });
    expect(plan("/home folder")).toMatchObject({ type: "chat", text: "/home folder" });
  });
  it("/research starts a report, /agent uses tools once, /image only with a GPU service", () => {
    expect(plan("/research solar subsidy in India")).toEqual({ type: "research", question: "solar subsidy in India" });
    expect(plan("/research")).toEqual({ type: "open", href: "/research" });
    expect(plan("/research x y z foo", { search: false }).type).toBe("error");
    expect(plan("/agent 18% of 4500")).toMatchObject({ type: "chat", text: "18% of 4500", agent: true });
    expect(plan("/image a red fort").type).toBe("error");
    expect(plan("/image a red fort", { imageGen: true })).toEqual({ type: "open", href: "/images", prompt: "a red fort" });
  });
  it("/translate picks the direction or takes a language", () => {
    expect(parseTranslate("good morning everyone")).toEqual({ target: "Hindi", text: "good morning everyone" });
    expect(parseTranslate("mujhe kal chhutti chahiye")).toMatchObject({ target: "English" });
    expect(parseTranslate("मुझे छुट्टी चाहिए")).toMatchObject({ target: "English" });
    expect(parseTranslate("to marathi good morning")).toEqual({ target: "Marathi", text: "good morning" });
    expect(parseTranslate("tamil mein: good night")).toEqual({ target: "Tamil", text: "good night" });
    expect(parseTranslate("English grammar is hard")).toEqual({ target: "Hindi", text: "English grammar is hard" });
    expect(plan("/translate aaj ka mausam accha hai")).toMatchObject({ web: false });
    expect(plan("hello")).toMatchObject({ web: undefined });
    expect(plan("/translate").type).toBe("error");
  });
  it("/summarize takes text, a mentioned file, attachments or the chat", () => {
    expect(plan("/summarize long text here")).toMatchObject({ text: expect.stringContaining("long text here") });
    expect(plan("/summarize @plan.pdf")).toMatchObject({ text: "Summarize @plan.pdf in short bullet points.", documentIds: ["d1"] });
    expect(plan("/summarize", { hasAttachments: true })).toMatchObject({ text: expect.stringContaining("attached") });
    expect(plan("/summarize", { hasMessages: true })).toMatchObject({ text: expect.stringContaining("conversation") });
    expect(plan("/summarize").type).toBe("error");
  });
});
