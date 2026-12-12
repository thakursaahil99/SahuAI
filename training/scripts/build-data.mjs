#!/usr/bin/env node
// Builds the sahu-1 training + eval files from the hand-written sources (build prompt §8.1, §8.3).
// Deterministic: same sources → byte-identical output. Run: node training/scripts/build-data.mjs
//
// Output (training/data/):
//   identity.jsonl          who / creator / model / privacy …  (~300)
//   honesty_refusals.jsonl  "I don't know" (pata nahi), clarifying, refusals, no fake sources (~300)
//   style_hinglish.jsonl    hand-written seed + citation examples + human-approved drafts
//   train.jsonl             all of the above, shuffled (what the notebook trains on)
//   eval_set.jsonl          held-out eval prompts (never trained on)
import path from "node:path";
import {
  DATA_DIR,
  detectLang,
  example,
  pick,
  readJsonl,
  rng,
  shuffle,
  systemWithSources,
  writeJsonl,
} from "./lib/common.mjs";
import { INTENTS, MULTI_TURN } from "./sources/identity.mjs";
import { CATEGORIES, PREFIXES } from "./sources/honesty.mjs";
import { STYLE_SEED, CITATION_SEED } from "./sources/style-seed.mjs";
import { EVAL_ITEMS } from "./sources/eval-set.mjs";

const SEED = 20261211;
const LANGS = ["hinglish", "hi", "en"];

/** Apply a casual prefix ("Bhai, …") without breaking the first word's capitalisation. */
function withPrefix(prefix, q) {
  if (!prefix) return q;
  const first = q[0];
  const lowered = /[A-Z]/.test(first) && !/^[A-Z]{2}/.test(q) && !/^I\b/.test(q) ? first.toLowerCase() + q.slice(1) : q;
  return prefix + lowered;
}

function dedupeByUser(rows) {
  const seen = new Set();
  return rows.filter((r) => {
    const key = r.messages
      .filter((m) => m.role !== "system")
      .map((m) => m.content)
      .join("\u0000");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// ── identity ──────────────────────────────────────────────────────────────
function buildIdentity() {
  const rand = rng(SEED + 1);
  const rows = [];
  for (const [intent, spec] of Object.entries(INTENTS)) {
    for (const lang of LANGS) {
      const questions = spec[lang] ?? [];
      const answers = spec.answers[lang] ?? [];
      if (!questions.length || !answers.length) continue;
      // Every question once with a rotating answer, so each answer variant is used.
      questions.forEach((q, i) => {
        rows.push(example(rand, [["user", q], ["assistant", answers[i % answers.length]]], { src: "identity", intent, lang }));
      });
      // A second pass with casual prefixes and a different answer, to reach ~300 without
      // repeating exact pairs.
      for (const q of shuffle(rand, questions).slice(0, questions.length)) {
        const prefix = pick(rand, PREFIXES[lang].filter(Boolean));
        rows.push(
          example(rand, [["user", withPrefix(prefix, q)], ["assistant", pick(rand, answers)]], {
            src: "identity",
            intent,
            lang,
          }),
        );
      }
    }
  }
  // Multi-turn conversations: each twice (with and without the system prompt).
  MULTI_TURN.forEach((turns, i) => {
    const lang = detectLang(turns[0][1]);
    rows.push(example(rand, turns, { src: "identity", intent: `multi_${i}`, lang }, { systemShare: 1 }));
    rows.push(example(rand, turns, { src: "identity", intent: `multi_${i}`, lang }, { systemShare: 0 }));
  });
  return dedupeByUser(rows);
}

// ── honesty & refusals ────────────────────────────────────────────────────
function buildHonesty() {
  const rand = rng(SEED + 2);
  const rows = [];
  for (const [category, items] of Object.entries(CATEGORIES)) {
    for (const [q, a] of items) {
      const lang = detectLang(q);
      // Original + up to 4 prefixed variants (unique prefixes only).
      const prefixes = ["", ...shuffle(rand, [...new Set(PREFIXES[lang].filter(Boolean))]).slice(0, 4)];
      for (const p of prefixes) {
        rows.push(example(rand, [["user", withPrefix(p, q)], ["assistant", a]], { src: "honesty", category, lang }));
      }
    }
  }
  return dedupeByUser(rows);
}

// ── style (seed + citations + reviewed drafts) ───────────────────────────
function buildStyle() {
  const rand = rng(SEED + 3);
  const rows = STYLE_SEED.map(([q, a]) => example(rand, [["user", q], ["assistant", a]], { src: "style_seed", lang: detectLang(q) }));

  for (const c of CITATION_SEED) {
    rows.push({
      messages: [
        { role: "system", content: systemWithSources(rand, c.query, c.sources) },
        { role: "user", content: c.q },
        { role: "assistant", content: c.a },
      ],
      meta: { src: "citation", lang: detectLang(c.q) },
    });
  }

  // Drafts a human approved with review-style.mjs (see training/README.md).
  const reviewed = readJsonl(path.join(DATA_DIR, "drafts", "style_reviewed.jsonl"));
  for (const r of reviewed) {
    rows.push(example(rand, [["user", r.prompt], ["assistant", r.answer]], { src: "style_reviewed", lang: detectLang(r.prompt) }));
  }
  return { rows: dedupeByUser(rows), reviewed: reviewed.length };
}

// ── eval ──────────────────────────────────────────────────────────────────
function buildEval() {
  const counters = {};
  return EVAL_ITEMS.map((item) => {
    counters[item.cat] = (counters[item.cat] ?? 0) + 1;
    return { id: `${item.cat}-${String(counters[item.cat]).padStart(3, "0")}`, ...item };
  });
}

const identity = buildIdentity();
const honesty = buildHonesty();
const { rows: style, reviewed } = buildStyle();
const evalSet = buildEval();

writeJsonl(path.join(DATA_DIR, "identity.jsonl"), identity);
writeJsonl(path.join(DATA_DIR, "honesty_refusals.jsonl"), honesty);
writeJsonl(path.join(DATA_DIR, "style_hinglish.jsonl"), style);
writeJsonl(path.join(DATA_DIR, "train.jsonl"), shuffle(rng(SEED + 9), [...identity, ...honesty, ...style]));
writeJsonl(path.join(DATA_DIR, "eval_set.jsonl"), evalSet);

if (reviewed === 0) {
  console.log(
    "\nℹ️  style_hinglish is only the hand-written seed so far. For 1000+ examples: draft-style.mjs → review-style.mjs → build-data.mjs again",
  );
}
console.log("\nNext step: node training/scripts/validate-data.mjs");
