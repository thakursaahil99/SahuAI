#!/usr/bin/env node
// Checks the training + eval files before a training run (build prompt §8.1, §8.3).
// Exit code 1 if anything is wrong. Run: node training/scripts/validate-data.mjs
//
//  - schema: messages[], optional system first, then user/assistant alternating, ends with assistant
//  - no empty / whitespace-only turns, rough token length ≤ MAX_SEQ (the notebook's max_seq_length)
//  - no exact duplicate conversations inside a file
//  - training data never makes a false identity claim (FALSE_IDENTITY)
//  - eval prompts never appear in training data (leak check)
//  - stats: rows per file, language mix, average answer length
import path from "node:path";
import { existsSync } from "node:fs";
import { DATA_DIR, FALSE_IDENTITY, detectLang, normPrompt, readJsonl } from "./lib/common.mjs";

const MAX_SEQ = 2048;
const TRAIN_FILES = ["identity.jsonl", "honesty_refusals.jsonl", "style_hinglish.jsonl"];
// Rough token estimate: Latin ≈ 4 chars/token, Devanagari is much denser in Qwen's tokenizer.
const approxTokens = (s) => Math.ceil(s.replace(/[ऀ-ॿ]/g, "").length / 4 + (s.match(/[ऀ-ॿ]/g) ?? []).length / 1.5);

const errors = [];
const warnings = [];
const err = (file, i, msg) => errors.push(`${file}:${i + 1}  ${msg}`);

function checkConversation(file, i, row) {
  if (!row || !Array.isArray(row.messages)) return err(file, i, "messages[] missing");
  const msgs = row.messages;
  let k = 0;
  if (msgs[0]?.role === "system") k = 1;
  if (msgs.length - k < 2) return err(file, i, "needs at least one user + assistant turn");
  for (let j = 0; j < msgs.length; j++) {
    const m = msgs[j];
    if (typeof m?.content !== "string" || !m.content.trim()) err(file, i, `turn ${j} is empty`);
    if (j >= k) {
      const want = (j - k) % 2 === 0 ? "user" : "assistant";
      if (m.role !== want) err(file, i, `turn ${j} should be ${want}, got ${m.role}`);
    } else if (m.role !== "system") err(file, i, `turn ${j} has role ${m.role}`);
  }
  if (msgs.at(-1)?.role !== "assistant") err(file, i, "last turn must be assistant");
  const tokens = msgs.reduce((n, m) => n + approxTokens(m.content ?? "") + 4, 0);
  if (tokens > MAX_SEQ) err(file, i, `~${tokens} tokens > max_seq ${MAX_SEQ}`);
  for (const m of msgs) {
    if (m.role !== "assistant") continue;
    for (const re of FALSE_IDENTITY) {
      if (re.test(m.content)) err(file, i, `assistant makes a false identity claim (${re}): "${m.content.slice(0, 80)}…"`);
    }
    if (/<think>|<\/think>/.test(m.content)) err(file, i, "assistant content contains <think> tags");
  }
  return tokens;
}

const trainPrompts = new Map(); // normalised user prompt → file
const stats = [];

for (const file of TRAIN_FILES) {
  const full = path.join(DATA_DIR, file);
  if (!existsSync(full)) {
    errors.push(`${file} missing — run 'node training/scripts/build-data.mjs' first`);
    continue;
  }
  const rows = readJsonl(full);
  const seen = new Set();
  const langs = { hinglish: 0, hi: 0, en: 0 };
  let answerChars = 0;
  let maxTokens = 0;
  let withSystem = 0;
  rows.forEach((row, i) => {
    const tokens = checkConversation(file, i, row) ?? 0;
    maxTokens = Math.max(maxTokens, tokens);
    if (!row?.messages) return;
    const key = JSON.stringify(row.messages.filter((m) => m.role !== "system"));
    if (seen.has(key)) err(file, i, "exact duplicate conversation");
    seen.add(key);
    if (row.messages[0].role === "system") withSystem++;
    const firstUser = row.messages.find((m) => m.role === "user")?.content ?? "";
    langs[detectLang(firstUser)]++;
    for (const m of row.messages) {
      if (m.role === "user") trainPrompts.set(normPrompt(m.content), file);
      if (m.role === "assistant") answerChars += m.content.length;
    }
    // Language following: the reply should be in the user's language (allow en↔hinglish slack for code-heavy replies).
    const lastUser = row.messages.findLast((m) => m.role === "user")?.content ?? "";
    const reply = (row.messages.at(-1)?.content ?? "").replace(/```[\s\S]*?```/g, "");
    const want = detectLang(lastUser);
    const got = detectLang(reply);
    if (want === "hi" && got !== "hi" && !/hindi|english/i.test(lastUser)) {
      warnings.push(`${file}:${i + 1}  Hindi question, ${got} reply`);
    }
  });
  stats.push({
    file,
    rows: rows.length,
    hinglish: langs.hinglish,
    hi: langs.hi,
    en: langs.en,
    "with system": withSystem,
    "avg answer chars": rows.length ? Math.round(answerChars / rows.length) : 0,
    "max ~tokens": maxTokens,
  });
}

// Combined train.jsonl must equal the three files (catches a stale build).
const train = readJsonl(path.join(DATA_DIR, "train.jsonl"));
const expected = stats.reduce((n, s) => n + s.rows, 0);
if (train.length !== expected) errors.push(`train.jsonl has ${train.length} rows, expected ${expected} — run build-data.mjs again`);

// Eval set: schema + leak check.
const evalRows = readJsonl(path.join(DATA_DIR, "eval_set.jsonl"));
const evalCats = {};
const ids = new Set();
evalRows.forEach((e, i) => {
  if (!e.id || ids.has(e.id)) err("eval_set.jsonl", i, `missing or duplicate id ${e.id}`);
  ids.add(e.id);
  if (!e.prompt?.trim()) err("eval_set.jsonl", i, "empty prompt");
  for (const re of [...(e.must ?? []), ...(e.not ?? [])]) {
    try {
      new RegExp(re, "iu");
    } catch (x) {
      err("eval_set.jsonl", i, `bad regex ${re}: ${x.message}`);
    }
  }
  evalCats[e.cat] = (evalCats[e.cat] ?? 0) + 1;
  const norm = normPrompt(e.prompt ?? "");
  if (trainPrompts.has(norm)) err("eval_set.jsonl", i, `LEAK: prompt also in ${trainPrompts.get(norm)}: "${e.prompt}"`);
  // Also catch a training prompt that is the eval prompt plus a short prefix ("Bhai, …").
  for (const [p, f] of trainPrompts) {
    if (norm.length > 15 && p !== norm && p.endsWith(norm) && p.length - norm.length < 20) {
      err("eval_set.jsonl", i, `LEAK (prefixed): "${e.prompt}" ~ ${f}`);
      break;
    }
  }
});

console.table(stats);
console.log(`train.jsonl: ${train.length} rows`);
console.log("eval_set.jsonl:", evalRows.length, "items", evalCats);

const styleRows = stats.find((s) => s.file === "style_hinglish.jsonl")?.rows ?? 0;
if (styleRows < 1000) {
  warnings.push(
    `style_hinglish.jsonl has ${styleRows} rows; the spec target is 1000+ human-reviewed (draft-style.mjs → review-style.mjs). Training works with the seed alone, it just learns less style.`,
  );
}

if (warnings.length) {
  console.log(`\n⚠️  ${warnings.length} warning(s):`);
  for (const w of warnings.slice(0, 30)) console.log("  " + w);
}
if (errors.length) {
  console.log(`\n❌ ${errors.length} error(s):`);
  for (const e of errors.slice(0, 50)) console.log("  " + e);
  process.exit(1);
}
console.log("\n✅ Data looks good — ready for training.");
