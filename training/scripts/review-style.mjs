#!/usr/bin/env node
// Human review of drafted style answers (build prompt §8.1: "human-reviewed").
// Shows each pending draft; you decide. Only approved ones become training data.
//
//   node training/scripts/review-style.mjs
//   keys:  a = approve   r = reject   s = skip (decide later)   q = save & quit
//
// Approved → training/data/drafts/style_reviewed.jsonl (build-data.mjs picks it up).
// Want to fix a draft's wording? Edit its "answer" in style_drafts.jsonl first (or edit
// style_reviewed.jsonl after approving) — then re-run build-data.mjs.
import { appendFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { DATA_DIR, readJsonl } from "./lib/common.mjs";

const DRAFTS = path.join(DATA_DIR, "drafts", "style_drafts.jsonl");
const REVIEWED = path.join(DATA_DIR, "drafts", "style_reviewed.jsonl");

const drafts = readJsonl(DRAFTS);
const pending = drafts.filter((d) => d.status === "pending");
if (!pending.length) {
  console.log("No pending drafts. First run: node training/scripts/draft-style.mjs --count 50");
  process.exit(0);
}
if (!process.stdin.isTTY) {
  console.error("This is interactive — run it in a terminal (not through a pipe).");
  process.exit(2);
}

const save = () => writeFileSync(DRAFTS, drafts.map((d) => JSON.stringify(d)).join("\n") + "\n", "utf8");

readline.emitKeypressEvents(process.stdin);
process.stdin.setRawMode(true);
const key = () =>
  new Promise((resolve) => {
    const onKey = (_s, k) => {
      if (k?.ctrl && k.name === "c") resolve("q");
      else if (["a", "r", "s", "q"].includes(k?.name)) resolve(k.name);
      else return;
      process.stdin.off("keypress", onKey);
    };
    process.stdin.on("keypress", onKey);
  });

let approved = 0;
let rejected = 0;
for (const [i, d] of pending.entries()) {
  console.clear();
  console.log(`Draft ${i + 1}/${pending.length}   (approved ${approved}, rejected ${rejected})\n`);
  console.log(`\x1b[36mUSER:\x1b[0m ${d.prompt}\n`);
  console.log(`\x1b[32mSAHU:\x1b[0m ${d.answer}\n`);
  console.log("Check: correct facts? natural Hinglish? not too long? no lies or invented numbers?");
  console.log("\n[a] approve   [r] reject   [s] skip   [q] save & quit");
  const k = await key();
  if (k === "q") break;
  if (k === "a") {
    d.status = "approved";
    appendFileSync(REVIEWED, JSON.stringify({ prompt: d.prompt, answer: d.answer }) + "\n", "utf8");
    approved++;
  } else if (k === "r") {
    d.status = "rejected";
    rejected++;
  }
  save();
}
save();
process.stdin.setRawMode(false);
console.log(`\nDone: ${approved} approved, ${rejected} rejected. Ab: node training/scripts/build-data.mjs && node training/scripts/validate-data.mjs`);
process.exit(0);
