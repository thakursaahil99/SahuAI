import { detectLang } from "@/lib/lang";

/**
 * Slash commands and @ mentions in the chat box (build prompt §11.4). Pure: turns the typed text
 * into a plan (send it, open a page, start a report); the chat page carries it out.
 */

export type CommandName = "research" | "image" | "code" | "translate" | "summarize" | "agent";

export interface ComposerFeatures {
  agent: boolean;
  search: boolean;
  imageGen: boolean;
}

export const COMMANDS: { name: CommandName; hint: string; needs?: keyof ComposerFeatures }[] = [
  { name: "research", hint: "Deep Research: a cited report from many sources", needs: "search" },
  { name: "image", hint: "Make a picture from a description", needs: "imageGen" },
  { name: "code", hint: "Write code for something" },
  { name: "translate", hint: "To English, or to Hindi. Or: /translate to Marathi …" },
  { name: "summarize", hint: "Short summary of a text, the attached files or this chat" },
  { name: "agent", hint: "Use tools for this message: search, calculate, read files…", needs: "agent" },
];

export interface MentionSources {
  documents: { id: string; filename: string }[];
  agents: { id: string; name: string; emoji: string }[];
}

export interface MenuItem {
  key: string;
  label: string;
  hint: string;
  icon: string;
  /** Replaces what was typed so far ("/tra" or "@no"). */
  insert: string;
}

export interface MenuState {
  kind: "command" | "mention";
  query: string;
  /** The typed token is text.slice(start, end). */
  start: number;
  end: number;
}

/** Is the cursor right after a "/word" at the start of the message, or after an "@word"? */
export function menuAt(text: string, caret: number): MenuState | null {
  const before = text.slice(0, caret);
  const slash = /^\s*\/(\w*)$/.exec(before);
  if (slash) return { kind: "command", query: slash[1]!.toLowerCase(), start: before.lastIndexOf("/"), end: caret };
  const at = /(?:^|\s)@([\p{L}\p{M}\p{N}._-]*)$/u.exec(before);
  if (at) return { kind: "mention", query: at[1]!.toLowerCase(), start: caret - at[1]!.length - 1, end: caret };
  return null;
}

export function menuItems(state: MenuState, sources: MentionSources, features: ComposerFeatures): MenuItem[] {
  const q = state.query;
  if (state.kind === "command") {
    return COMMANDS.filter((c) => c.name.startsWith(q) && (!c.needs || features[c.needs])).map((c) => ({
      key: c.name,
      label: `/${c.name}`,
      hint: c.hint,
      icon: "⌘",
      insert: `/${c.name} `,
    }));
  }
  const has = (s: string) => s.toLowerCase().includes(q);
  return [
    ...(features.search && "web".startsWith(q) ? [{ key: "web", label: "@web", hint: "Search the web for this message", icon: "🌐", insert: "@web " }] : []),
    ...sources.agents.filter((a) => has(a.name)).map((a) => ({ key: `a-${a.id}`, label: `@${a.name}`, hint: "Ask this agent (opens a new chat)", icon: a.emoji, insert: `@${a.name} ` })),
    ...sources.documents.filter((d) => has(d.filename)).map((d) => ({ key: `d-${d.id}`, label: `@${d.filename}`, hint: "Use this document", icon: "📄", insert: `@${d.filename} ` })),
  ].slice(0, 8);
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const mention = (name: string) => new RegExp(`(^|\\s)@${escapeRe(name)}(?![\\p{L}\\p{M}\\p{N}_-])`, "iu");

export interface Mentions {
  /** The message without "@web" and the agent's name; document names stay, the model should see them. */
  text: string;
  web: boolean;
  agentId: string | null;
  documentIds: string[];
}

export function resolveMentions(input: string, sources: MentionSources): Mentions {
  let text = input;
  let rest = input; // longer names first, so "@plan.pdf" isn't also found inside "@plan.pdf.txt"
  const documentIds: string[] = [];
  for (const d of [...sources.documents].sort((a, b) => b.filename.length - a.filename.length)) {
    const re = mention(d.filename);
    if (!re.test(rest)) continue;
    documentIds.push(d.id);
    rest = rest.replace(re, "$1");
  }
  let agentId: string | null = null;
  for (const a of [...sources.agents].sort((x, y) => y.name.length - x.name.length)) {
    if (!mention(a.name).test(rest)) continue;
    agentId = a.id;
    text = text.replace(mention(a.name), "$1");
    break;
  }
  const web = mention("web").test(rest);
  if (web) text = text.replace(mention("web"), "$1");
  return { text: text.replace(/[ \t]{2,}/g, " ").trim(), web, agentId, documentIds: documentIds.slice(0, 20) };
}

export type SendPlan =
  /** web: true = search, false = don't (translating "aaj ka mausam" needs no news), absent = the usual setting. */
  | { type: "chat"; text: string; agent?: boolean; web?: boolean; documentIds: string[] }
  | { type: "open"; href: string; prompt?: string }
  | { type: "research"; question: string }
  | { type: "error"; message: string };

const LANGUAGES =
  "english|hindi|hinglish|marathi|punjabi|gujarati|bengali|bangla|tamil|telugu|kannada|malayalam|urdu|odia|assamese|nepali|sanskrit|bhojpuri|french|german|spanish|italian|portuguese|russian|arabic|japanese|chinese|korean";

/** "to Marathi good morning", "hindi mein: …", "english: …" → the target language + the text. */
export function parseTranslate(arg: string): { target: string; text: string } {
  const m =
    new RegExp(`^(?:in)?to\\s+(${LANGUAGES})\\b\\s*[:,-]?\\s*([\\s\\S]*)$`, "i").exec(arg) ??
    new RegExp(`^(${LANGUAGES})(?:\\s+(?:mein|me|main|mai))?\\s*:\\s*([\\s\\S]*)$`, "i").exec(arg) ??
    new RegExp(`^(${LANGUAGES})\\s+(?:mein|me|main|mai)\\b\\s*([\\s\\S]*)$`, "i").exec(arg);
  if (m) return { target: m[1]![0]!.toUpperCase() + m[1]!.slice(1).toLowerCase(), text: m[2]!.trim() };
  return { target: detectLang(arg) === "en" ? "Hindi" : "English", text: arg };
}

export function planSend(input: string, sources: MentionSources, ctx: ComposerFeatures & { hasAttachments: boolean; hasMessages: boolean }): SendPlan {
  const m = resolveMentions(input, sources);
  const chat = (text: string, extra: { agent?: boolean; offline?: boolean } = {}): SendPlan =>
    m.agentId ? { type: "open", href: `/chat?agent=${m.agentId}`, prompt: text } : { type: "chat", text, web: m.web || (extra.offline ? false : undefined), documentIds: m.documentIds, ...(extra.agent && { agent: true }) };
  const error = (message: string): SendPlan => ({ type: "error", message });

  const cmd = /^\/(\w+)(?:\s+([\s\S]*))?$/.exec(m.text);
  const name = cmd?.[1]?.toLowerCase();
  if (!cmd || !COMMANDS.some((c) => c.name === name)) {
    return m.text ? chat(m.text) : error(m.agentId ? "Write what the agent should do." : "Write your question too.");
  }
  const arg = (cmd[2] ?? "").trim();
  switch (name as CommandName) {
    case "research":
      if (!ctx.search) return error("Deep Research needs web search, which is off on this server.");
      if (!arg) return { type: "open", href: "/research" };
      return arg.length < 8 ? error("Write the research question in a few more words.") : { type: "research", question: arg };
    case "image":
      return ctx.imageGen ? { type: "open", href: "/images", prompt: arg || undefined } : error("This server can't make images (it needs a bigger graphics card).");
    case "code":
      return arg ? chat(`Write code for this: ${arg}\n\nGive complete, working code and a short explanation.`) : error("Write what the code should do, e.g. /code reverse a list in Python");
    case "translate": {
      const t = parseTranslate(arg);
      return t.text ? chat(`Translate this to ${t.target}. Reply only with the translation.\n\n${t.text}`, { offline: true }) : error("Write the text to translate, e.g. /translate to Marathi good morning");
    }
    case "summarize":
      if (arg && !(m.documentIds.length && arg.startsWith("@"))) return chat(`Summarize this in short bullet points:\n\n${arg}`, { offline: true });
      if (m.documentIds.length) return chat(`Summarize ${arg} in short bullet points.`, { offline: true });
      if (ctx.hasAttachments) return chat("Summarize the attached files in short bullet points.", { offline: true });
      return ctx.hasMessages ? chat("Summarize our conversation so far in short bullet points.", { offline: true }) : error("Paste the text to summarize, or attach a file.");
    case "agent":
      if (!ctx.agent) return error("Agent mode isn't available with this server's model.");
      return arg ? chat(arg, { agent: true }) : error("Write what Sahu should do with its tools.");
  }
}
