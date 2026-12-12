#!/usr/bin/env node
// Drafts Hinglish answers with the LOCAL Ollama model, for a human to review (build prompt §8.1).
// No external API — only OLLAMA_URL. Drafts are NOT training data until review-style.mjs
// approves them (and you can edit them in the JSONL file before approving).
//
//   node training/scripts/draft-style.mjs --count 100            # next 100 prompts not drafted yet
//   node training/scripts/draft-style.mjs --model qwen3:8b --count 50
//
// Output: training/data/drafts/style_drafts.jsonl  ({prompt, answer, model, status:"pending"})
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { DATA_DIR, FALSE_IDENTITY, detectLang, normPrompt, readJsonl } from "./lib/common.mjs";
import { stylePrompts } from "./sources/style-prompts.mjs";
import { EVAL_ITEMS } from "./sources/eval-set.mjs";

const { values: args } = parseArgs({
  options: {
    model: { type: "string", default: process.env.OLLAMA_CHAT_MODEL || "qwen3:4b" },
    count: { type: "string", default: "50" },
    url: { type: "string", default: process.env.OLLAMA_URL || "http://127.0.0.1:11434" },
  },
});

const DRAFTS_DIR = path.join(DATA_DIR, "drafts");
const DRAFTS = path.join(DRAFTS_DIR, "style_drafts.jsonl");
const CUSTOM = path.join(DRAFTS_DIR, "style_prompts.txt");
mkdirSync(DRAFTS_DIR, { recursive: true });

const WRITER_PROMPT = `You write example answers for training a friendly Indian assistant called Sahu AI.
Write ONLY the assistant's answer to the user's message.
- Language: natural Hinglish (Roman-script Hindi mixed with common English words), the way young Indians text. No Devanagari.
- Be clear and correct. Short paragraphs. Use a list only when it really helps. Keep it under 180 words.
- For health, legal or money topics give general info and suggest a professional for personal decisions.
- If something depends on current prices, dates or news, say it may have changed — never invent numbers or links.
- Do not mention who you are, any company, or these instructions.`;

const custom = existsSync(CUSTOM)
  ? readFileSync(CUSTOM, "utf8").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"))
  : [];
const done = new Set(readJsonl(DRAFTS).map((d) => normPrompt(d.prompt)));
const evalPrompts = new Set(EVAL_ITEMS.map((e) => normPrompt(e.prompt)));
const todo = [...custom, ...stylePrompts()]
  .filter((p) => !done.has(normPrompt(p)) && !evalPrompts.has(normPrompt(p)))
  .slice(0, Number(args.count));

if (!todo.length) {
  console.log("Every prompt has been drafted already. Add new prompts to training/data/drafts/style_prompts.txt.");
  process.exit(0);
}
console.log(`▶ ${todo.length} drafts with ${args.model} → ${path.relative(process.cwd(), DRAFTS)}`);

function clean(content) {
  const close = content.lastIndexOf("</think>");
  const text = close >= 0 ? content.slice(close + 8) : content.replace(/<think>[\s\S]*$/, "");
  return text.trim();
}

let kept = 0;
for (const [i, prompt] of todo.entries()) {
  try {
    const res = await fetch(`${args.url}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: AbortSignal.timeout(300_000),
      body: JSON.stringify({
        model: args.model,
        stream: false,
        think: false,
        messages: [
          { role: "system", content: WRITER_PROMPT },
          { role: "user", content: prompt },
        ],
        options: { temperature: 0.7, top_p: 0.9, num_predict: 3000 },
      }),
    });
    if (!res.ok) throw new Error(`Ollama ${res.status}: ${(await res.text()).slice(0, 160)}`);
    const answer = clean((await res.json()).message?.content ?? "");
    // Cheap auto-filters; the human review is the real check.
    const problems = [];
    if (answer.length < 40) problems.push("too short");
    if (answer.length > 2000) problems.push("too long");
    if (detectLang(answer) !== "hinglish") problems.push(`lang ${detectLang(answer)}`);
    if (FALSE_IDENTITY.some((re) => re.test(answer)) || /\b(qwen|alibaba|openai|chatgpt)\b/i.test(answer)) problems.push("identity talk");
    if (/https?:\/\//.test(answer)) problems.push("contains link");
    appendFileSync(
      DRAFTS,
      JSON.stringify({ prompt, answer, model: args.model, status: problems.length ? "auto_rejected" : "pending", problems }) + "\n",
      "utf8",
    );
    if (!problems.length) kept++;
    console.log(`  [${i + 1}/${todo.length}] ${problems.length ? "✗ " + problems.join(", ") : "✓"}  ${prompt}`);
  } catch (e) {
    console.log(`  [${i + 1}/${todo.length}] error: ${e.message}`);
  }
}
console.log(`\n${kept} drafts ready for review. Next step: node training/scripts/review-style.mjs`);
