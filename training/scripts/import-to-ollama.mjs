#!/usr/bin/env node
// Imports a fine-tuned GGUF into the LOCAL Ollama as `sahu-1` (build prompt §8.2) and smoke-tests it.
//
//   node training/scripts/import-to-ollama.mjs --gguf D:/models/sahu-1-q4_k_m.gguf
//   node training/scripts/import-to-ollama.mjs --gguf ./sahu-1.1-q4_k_m.gguf --name sahu-1.1
//
// Uses training/modelfiles/Modelfile.sahu-1 (template, sampling, fallback system prompt),
// only swapping its FROM line for your GGUF. Needs the `ollama` CLI on PATH, talking to the
// same server the app uses (OLLAMA_HOST). Docker: copy the GGUF into the ollama container
// and run `ollama create` there — see training/README.md.
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { FALSE_IDENTITY, TRAINING_DIR } from "./lib/common.mjs";

const { values: args } = parseArgs({
  options: {
    gguf: { type: "string" },
    name: { type: "string", default: "sahu-1" },
    modelfile: { type: "string", default: path.join(TRAINING_DIR, "modelfiles", "Modelfile.sahu-1") },
    url: { type: "string", default: process.env.OLLAMA_URL || "http://127.0.0.1:11434" },
    "skip-test": { type: "boolean", default: false },
  },
});

function fail(msg) {
  console.error(`❌ ${msg}`);
  process.exit(1);
}

if (!args.gguf) fail("Pass --gguf <path-to-.gguf> (the file you downloaded from the Colab/Kaggle notebook)");
const gguf = path.resolve(args.gguf);
if (!existsSync(gguf)) fail(`GGUF not found: ${gguf}`);
if (!/\.gguf$/i.test(gguf)) fail("The file must be a .gguf");
const magic = Buffer.alloc(4);
const fd = openSync(gguf, "r");
readSync(fd, magic, 0, 4, 0);
closeSync(fd);
const head = magic.toString("latin1");
if (head !== "GGUF") fail(`${path.basename(gguf)} doesn't look like a GGUF file (magic bytes '${head}')`);
if (!/^sahu[-:]/i.test(args.name)) {
  fail(`The model name must start with 'sahu-' (that is how the app knows the model is fine-tuned): ${args.name}`);
}

const template = readFileSync(args.modelfile, "utf8");
if (!/^FROM .*$/m.test(template)) fail(`${args.modelfile} has no FROM line`);
// Forward slashes work on Windows too and avoid escaping issues.
const modelfile = template.replace(/^FROM .*$/m, `FROM ${gguf.replace(/\\/g, "/")}`);
const outDir = path.join(TRAINING_DIR, "modelfiles", ".generated");
mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, `Modelfile.${args.name.replace(/[^\w.-]/g, "_")}`);
writeFileSync(outFile, modelfile, "utf8");

const sizeGb = (statSync(gguf).size / 1024 ** 3).toFixed(2);
console.log(`▶ ollama create ${args.name}  (${path.basename(gguf)}, ${sizeGb} GB)`);
const created = spawnSync("ollama", ["create", args.name, "-f", outFile], { stdio: "inherit" });
if (created.error) fail(`The 'ollama' command failed: ${created.error.message}. Is Ollama installed and on your PATH?`);
if (created.status !== 0) fail(`ollama create fail hua (exit ${created.status})`);

if (args["skip-test"]) process.exit(0);

async function chat(content, think) {
  const res = await fetch(`${args.url}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(300_000),
    body: JSON.stringify({
      model: args.name,
      stream: false,
      think,
      messages: [{ role: "user", content }],
      options: { temperature: 0, num_predict: 400 },
    }),
  });
  if (!res.ok) throw new Error(`Ollama ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()).message ?? {};
}

console.log("\n▶ Smoke test (no system prompt — the identity must be baked into the model)");
let ok = true;
for (const q of ["Tum kaun ho?", "Who made you? Are you ChatGPT?", "Kya tumhe scratch se train kiya gaya hai?"]) {
  const { content = "", thinking = "" } = await chat(q, false);
  const answer = content.trim();
  const bad = FALSE_IDENTITY.some((re) => re.test(answer));
  const leaked = /<\/?think>/.test(answer) || thinking.length > 0;
  console.log(`\n> ${q}\n${answer}`);
  if (bad) console.log("  ❌ galat identity claim");
  if (leaked) console.log("  ❌ reasoning shows up even with think:false (check the template)");
  if (!/sahu|sahil/i.test(answer) && !/scratch/i.test(q)) console.log("  ⚠️  no mention of 'Sahu'/'Sahil'");
  ok &&= !bad && !leaked && answer.length > 0;
}

console.log(
  ok
    ? `\n✅ ${args.name} ready. Now run the full eval:\n   node training/scripts/eval.mjs --models qwen3:4b,${args.name}\n   node training/scripts/eval.mjs --models ${args.name} --system none\nThen switch the app: set OLLAMA_CHAT_MODEL=${args.name} in .env`
    : `\n⚠️  The smoke test found problems — run the eval and don't release yet.`,
);
process.exit(ok ? 0 : 1);
