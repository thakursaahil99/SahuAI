#!/usr/bin/env node
/**
 * One-command local start, no Docker:   pnpm local   (or double-click start-sahu.cmd on Windows)
 *
 *  1. Creates .env from .env.example on first run (embedded database, fresh AUTH_SECRET).
 *  2. Checks Ollama and whether Sahu AI is already running.
 *  3. Builds a production copy into apps/web/.next-local when the code changed
 *     (separate from .next, so it never disturbs `pnpm dev`).
 *  4. Starts it on http://localhost:3000 (SAHU_PORT to change) and opens the browser.
 *
 * Production mode serves every page instantly; `pnpm dev` compiles each page on its
 * first visit, which can take 30–60 s on a slow PC.
 *
 * Flags: --rebuild (force a build), --no-open (don't open the browser).
 */
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const webDir = path.join(repoRoot, "apps", "web");
const envFile = path.join(repoRoot, ".env");
const distDir = ".next-local";
const args = new Set(process.argv.slice(2));
const port = Number(process.env.SAHU_PORT || 3000);
const url = `http://localhost:${port}`;
const isWin = process.platform === "win32";

const say = (msg) => console.log(`[sahu] ${msg}`);
const fail = (msg) => {
  console.error(`\n[sahu] ✖ ${msg}\n`);
  process.exit(1);
};

// ── 1. .env ──────────────────────────────────────────────────────────────────
function readEnv() {
  const vars = {};
  if (!existsSync(envFile)) return vars;
  for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (m) vars[m[1]] = m[2].replace(/^["']|["']$/g, "").trim();
  }
  return vars;
}

/** Sets KEY=value in .env, replacing an existing (possibly empty) line or appending one. */
function setEnv(key, value) {
  const text = readFileSync(envFile, "utf8");
  const re = new RegExp(`^\\s*${key}\\s*=.*$`, "m");
  writeFileSync(envFile, re.test(text) ? text.replace(re, `${key}=${value}`) : `${text.trimEnd()}\n${key}=${value}\n`);
}

if (!existsSync(envFile)) {
  const example = path.join(repoRoot, ".env.example");
  if (!existsSync(example)) fail(".env.example is missing — is this the Sahu AI folder?");
  writeFileSync(envFile, readFileSync(example, "utf8"));
  say("created .env from .env.example");
}
{
  const env = readEnv();
  if (!env.DATABASE_URL) {
    setEnv("DATABASE_URL", "pglite:./data/pgdata");
    say("DATABASE_URL was empty → using the embedded database (apps/web/data/pgdata)");
  }
  if (!env.AUTH_SECRET || env.AUTH_SECRET.length < 32) {
    setEnv("AUTH_SECRET", randomBytes(32).toString("hex"));
    say("generated a new AUTH_SECRET in .env");
  }
}
const env = readEnv();

// ── 2. Already running? Ollama up? ───────────────────────────────────────────
async function reachable(target, ms = 3000) {
  try {
    const res = await fetch(target, { signal: AbortSignal.timeout(ms) });
    return res.status < 500;
  } catch {
    return false;
  }
}

function openBrowser() {
  if (args.has("--no-open")) return;
  const cmd = isWin ? ["cmd", ["/c", "start", "", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  spawn(cmd[0], cmd[1], { stdio: "ignore", detached: true }).unref();
}

if (env.DATABASE_URL.startsWith("pglite:")) {
  const dir = path.resolve(webDir, env.DATABASE_URL.slice("pglite:".length).trim());
  const lock = `${dir}.lock`;
  if (existsSync(lock)) {
    const pid = Number(readFileSync(lock, "utf8").trim());
    let alive = false;
    try {
      process.kill(pid, 0);
      alive = true;
    } catch (err) {
      alive = err.code === "EPERM";
    }
    if (alive) {
      if (await reachable(`${url}/api/health`)) {
        say(`Sahu AI is already running → ${url}`);
        openBrowser();
        process.exit(0);
      }
      fail(
        `Another Sahu AI server (pid ${pid}) is using the database, but not on ${url}.\n` +
          `        Open the address that server runs on, or stop it (Ctrl+C in its window) and run this again.`,
      );
    }
  }
}

const ollama = env.OLLAMA_URL || "http://127.0.0.1:11434";
if (!(await reachable(`${ollama}/api/tags`))) {
  say(`⚠ Ollama is not answering at ${ollama}. Start the Ollama app — chat needs it (login and the rest still work).`);
}

// ── 3. Build when needed ─────────────────────────────────────────────────────
function newestMtime(p) {
  if (!existsSync(p)) return 0;
  const st = statSync(p);
  if (!st.isDirectory()) return st.mtimeMs;
  let max = 0;
  for (const entry of readdirSync(p)) {
    if (entry === "node_modules" || entry.startsWith(".next") || entry === "data") continue;
    max = Math.max(max, newestMtime(path.join(p, entry)));
  }
  return max;
}

const buildId = path.join(webDir, distDir, "BUILD_ID");
const sources = ["app", "components", "lib", "public", "instrumentation.ts", "next.config.ts", "package.json", "postcss.config.mjs"]
  .map((p) => path.join(webDir, p))
  .concat([path.join(repoRoot, "packages", "shared", "src")]);
const builtAt = existsSync(buildId) ? statSync(buildId).mtimeMs : 0;
const changedAt = Math.max(...sources.map(newestMtime));

const childEnv = { ...process.env, NEXT_DIST_DIR: distDir, NEXT_TELEMETRY_DISABLED: "1" };
if (args.has("--rebuild") || builtAt < changedAt) {
  say(builtAt ? "code changed → rebuilding (1–3 minutes)…" : "first run → building the app (1–3 minutes, only once)…");
  // One command string (shell needed on Windows for pnpm.cmd; nothing user-supplied goes into it).
  const res = spawnSync("pnpm --filter @sahu/web build", { cwd: repoRoot, env: childEnv, stdio: "inherit", shell: true });
  if (res.status !== 0) fail("the build failed — see the errors above.");
}

// ── 4. Start ─────────────────────────────────────────────────────────────────
say(`starting on ${url} …`);
if (!Number.isInteger(port) || port < 1 || port > 65535) fail(`SAHU_PORT must be a port number, got "${process.env.SAHU_PORT}"`);
const server = spawn(`pnpm --filter @sahu/web exec next start -p ${port}`, {
  cwd: repoRoot,
  env: { ...childEnv, NODE_ENV: "production" },
  stdio: "inherit",
  shell: true,
});
server.on("exit", (code) => process.exit(code ?? 0));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => server.kill(sig));

for (let i = 0; i < 120; i++) {
  await new Promise((r) => setTimeout(r, 1000));
  if (await reachable(`${url}/api/health`, 5000)) {
    const lan = Object.values(networkInterfaces())
      .flat()
      .filter((a) => a && a.family === "IPv4" && !a.internal)
      .map((a) => `http://${a.address}:${port}`);
    console.log(`\n  ✅ Sahu AI is running → ${url}`);
    if (lan.length) console.log(`     On your phone (same Wi-Fi): ${lan.join("  or  ")}`);
    console.log("     The first account you create becomes the admin. Press Ctrl+C here to stop.\n");
    openBrowser();
    break;
  }
}
