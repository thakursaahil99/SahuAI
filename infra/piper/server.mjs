#!/usr/bin/env node
// Sahu AI — tiny HTTP wrapper around the Piper TTS binary (Phase 7). No npm dependencies.
//
// Piper (MIT, rhasspy/piper 2023.11.14-2) runs as a separate, unmodified process (one warm one per voice).
// It embeds espeak-ng (GPL-3.0) for phonemes — see LICENSES.md ("Copyleft notes").
//
//   GET  /health      → { status: "ok", voices: <n> }
//   GET  /voices      → { voices: [{ name, language, sampleRate }] }
//   POST /synthesize  { voice, text } → raw 16-bit mono PCM, header x-sample-rate
//
// Env: PIPER_BIN (piper executable), VOICES_DIR (folder with <voice>.onnx + <voice>.onnx.json),
//      HOST (default 127.0.0.1), PORT (default 5002), MAX_CONCURRENT (default 2),
//      TMP_DIR (default: a new folder in the OS temp dir).
// Only the web app talks to this server; keep it off the public internet.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";

const PIPER_BIN = process.env.PIPER_BIN || "piper";
const VOICES_DIR = path.resolve(process.env.VOICES_DIR || "./voices");
const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT || 5002);
const MAX_CONCURRENT = Math.max(1, Number(process.env.MAX_CONCURRENT || 2));
const MAX_TEXT = 6000;
const TIMEOUT_MS = 90_000;

/** Voice name → { model, sampleRate, language }. Re-read on each /voices so new downloads show up. */
function loadVoices() {
  const voices = new Map();
  if (!existsSync(VOICES_DIR)) return voices;
  for (const file of readdirSync(VOICES_DIR)) {
    if (!file.endsWith(".onnx")) continue;
    const name = file.slice(0, -".onnx".length);
    const cfgPath = path.join(VOICES_DIR, `${file}.json`);
    if (!existsSync(cfgPath)) continue;
    try {
      const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
      voices.set(name, {
        model: path.join(VOICES_DIR, file),
        sampleRate: Number(cfg?.audio?.sample_rate) || 22050,
        language: cfg?.language?.code ?? cfg?.espeak?.voice ?? null,
      });
    } catch {
      /* skip broken config */
    }
  }
  return voices;
}

// ── Warm workers ──
// Starting Piper costs ~2–3 s (process + voice load) while speaking a sentence takes ~0.1 s
// per second of audio. So each voice keeps one long-lived Piper process in --json-input mode:
// we write {"text","output_file"} lines, Piper prints each finished file path in order.
// A worker idles out after IDLE_MS and is restarted on the next request (or after a crash).

const IDLE_MS = 10 * 60 * 1000;
// Piper writes each utterance to a file here (removed right after reading). Temp-folder cleaners
// may delete it under a long-running server, so it is re-created before every write.
const TMP_DIR = process.env.TMP_DIR ? path.resolve(process.env.TMP_DIR) : mkdtempSync(path.join(tmpdir(), "sahu-piper-"));
const workers = new Map(); // voice name → worker
let fileSeq = 0;

function startWorker(name, voice) {
  const child = spawn(PIPER_BIN, ["--model", voice.model, "--json-input", "--output_dir", TMP_DIR, "--quiet"], {
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  const w = { child, waiters: [], chain: Promise.resolve(), idle: null, stderr: "", dead: false };
  let buf = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (d) => {
    buf += d;
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) w.waiters.shift()?.resolve(line);
    }
  });
  child.stderr.on("data", (d) => (w.stderr = (w.stderr + d).slice(-2000)));
  const die = (why) => {
    if (w.dead) return;
    w.dead = true;
    clearTimeout(w.idle);
    if (workers.get(name) === w) workers.delete(name);
    for (const x of w.waiters.splice(0)) x.reject(new Error(`piper stopped (${why}): ${w.stderr.trim().slice(-300)}`));
  };
  child.on("error", (e) => die(e.message));
  child.on("close", (code) => die(`exit ${code}`));
  child.stdin.on("error", () => die("stdin closed"));
  return w;
}

function getWorker(name, voice) {
  let w = workers.get(name);
  if (!w || w.dead) {
    w = startWorker(name, voice);
    workers.set(name, w);
  }
  clearTimeout(w.idle);
  w.idle = setTimeout(() => w.child.kill(), IDLE_MS);
  w.idle.unref?.();
  return w;
}

/** One utterance → raw 16-bit PCM (the WAV Piper wrote, minus its header). Serialised per voice. */
function synthesize(name, voice, text, signal) {
  const w = getWorker(name, voice);
  const run = async () => {
    if (signal.aborted) throw new Error("aborted");
    const file = path.join(TMP_DIR, `${process.pid}-${++fileSeq}.wav`);
    const done = new Promise((resolve, reject) => w.waiters.push({ resolve, reject }));
    const timer = setTimeout(() => w.child.kill("SIGKILL"), TIMEOUT_MS); // kills → waiters reject
    try {
      mkdirSync(TMP_DIR, { recursive: true });
      w.child.stdin.write(JSON.stringify({ text, output_file: file }) + "\n", "utf8");
      await done;
      const wav = await readFile(file);
      return pcmFromWav(wav);
    } finally {
      clearTimeout(timer);
      rm(file, { force: true }).catch(() => {});
    }
  };
  const p = w.chain.then(run, run);
  w.chain = p.catch(() => {});
  return p;
}

/** Piper writes a plain 44-byte PCM WAV header; find the data chunk to be safe. */
function pcmFromWav(wav) {
  let pos = 12;
  while (pos + 8 <= wav.length) {
    const id = wav.toString("ascii", pos, pos + 4);
    const size = wav.readUInt32LE(pos + 4);
    if (id === "data") return wav.subarray(pos + 8, Math.min(wav.length, pos + 8 + size));
    pos += 8 + size + (size % 2);
  }
  throw new Error("piper wrote an unreadable WAV file");
}

let active = 0;
const waiting = [];
async function slot() {
  if (active < MAX_CONCURRENT) {
    active++;
    return;
  }
  await new Promise((resolve) => waiting.push(resolve));
  active++;
}
function release() {
  active--;
  waiting.shift()?.();
}

function send(res, status, body, headers = {}) {
  const isJson = !(body instanceof Buffer);
  const data = isJson ? JSON.stringify(body) : body;
  res.writeHead(status, {
    "content-type": isJson ? "application/json" : "application/octet-stream",
    "content-length": Buffer.byteLength(data),
    "cache-control": "no-store",
    ...headers,
  });
  res.end(data);
}

async function readJson(req, limit = 64 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw Object.assign(new Error("body too large"), { status: 413 });
    chunks.push(c);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  try {
    if (req.method === "GET" && url.pathname === "/health") {
      return send(res, 200, { status: "ok", voices: loadVoices().size });
    }
    if (req.method === "GET" && url.pathname === "/voices") {
      const voices = [...loadVoices()].map(([name, v]) => ({ name, language: v.language, sampleRate: v.sampleRate }));
      return send(res, 200, { voices });
    }
    if (req.method === "POST" && url.pathname === "/synthesize") {
      const body = await readJson(req);
      const text = typeof body?.text === "string" ? body.text.replace(/\s+/g, " ").trim() : "";
      if (!text) return send(res, 400, { error: "text is required" });
      if (text.length > MAX_TEXT) return send(res, 413, { error: `text longer than ${MAX_TEXT} characters` });
      // Voice names come from our own folder listing, never used as a raw path.
      const voiceName = String(body?.voice ?? "");
      const voice = loadVoices().get(voiceName);
      if (!voice) return send(res, 404, { error: `unknown voice "${body?.voice}"` });

      const ac = new AbortController();
      res.on("close", () => ac.abort());
      await slot();
      try {
        const pcm = await synthesize(voiceName, voice, text, ac.signal);
        return send(res, 200, pcm, { "x-sample-rate": String(voice.sampleRate), "content-type": "audio/L16" });
      } finally {
        release();
      }
    }
    send(res, 404, { error: "not found" });
  } catch (e) {
    if (!res.headersSent) send(res, e?.status ?? 500, { error: e instanceof Error ? e.message : String(e) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[piper] listening on http://${HOST}:${PORT} · voices: ${[...loadVoices().keys()].join(", ") || "none"} · bin: ${PIPER_BIN}`);
});
