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
 * Flags: --rebuild (force a build), --no-open (don't open the browser),
 *        --public (also open a free Cloudflare quick tunnel → a public https://….trycloudflare.com link;
 *                  needs cloudflared installed, no Cloudflare account. The link changes on every start;
 *                  infra/scripts/vercel-proxy.mjs gives it a permanent https://….vercel.app address).
 */
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isProxySetUp, pointVercelAt, proxySecret } from "./vercel-proxy.mjs";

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
  // The secret lets the app trust the visitor IP that our own Vercel proxy reports.
  env: { ...childEnv, NODE_ENV: "production", ...(args.has("--public") && isProxySetUp() && { PROXY_SECRET: proxySecret() }) },
  stdio: "inherit",
  shell: true,
});
let serverExited = false;
server.on("exit", (code) => {
  serverExited = true;
  process.exit(code ?? 0);
});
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
    if (args.has("--public")) startTunnel();
    void warmUpModel();
    break;
  }
}

/**
 * Loads the chat model into memory now, with the same num_ctx the app uses (a different
 * value would make Ollama reload it), so the first visitor doesn't wait ~20 s for it.
 */
async function warmUpModel() {
  try {
    await fetch(`${ollama}/api/generate`, {
      method: "POST",
      body: JSON.stringify({
        model: env.OLLAMA_CHAT_MODEL || "qwen3:4b",
        keep_alive: env.OLLAMA_KEEP_ALIVE ? (Number.isNaN(Number(env.OLLAMA_KEEP_ALIVE)) ? env.OLLAMA_KEEP_ALIVE : Number(env.OLLAMA_KEEP_ALIVE)) : -1,
        options: { num_ctx: Number(env.OLLAMA_NUM_CTX || 8192) },
      }),
      signal: AbortSignal.timeout(180_000),
    });
    say("model loaded and ready ✅");
  } catch {
    /* Ollama not running: chat will say so */
  }
}

/** Points the permanent Vercel address at this start's tunnel link. */
async function updateVercel(link, attempt = 1) {
  try {
    const address = await pointVercelAt(link);
    console.log(`\n  ⭐ Permanent link: ${address}\n`);
  } catch (err) {
    if (attempt >= 5) return say(`⚠ couldn't update the Vercel address (${err.message}). The link above still works.`);
    say(`⚠ couldn't update the Vercel address, trying again in ${20 * attempt} s…`);
    setTimeout(() => void updateVercel(link, attempt + 1), 20_000 * attempt);
  }
}

/** Free public link: Cloudflare quick tunnel (https, no account, no open ports on the router). */
function startTunnel(attempt = 1) {
  const candidates = isWin
    ? ["C:/Program Files (x86)/cloudflared/cloudflared.exe", "C:/Program Files/cloudflared/cloudflared.exe", "cloudflared"]
    : ["cloudflared"];
  const bin = candidates.find((c) => c === "cloudflared" || existsSync(c));
  if (attempt === 1 && !env.TRUSTED_IP_HEADER) {
    say("⚠ set TRUSTED_IP_HEADER=cf-connecting-ip in .env, otherwise all visitors share one login/sign-up rate limit");
  }
  const tunnel = spawn(bin, ["tunnel", "--no-autoupdate", "--url", url], { stdio: ["ignore", "pipe", "pipe"] });
  tunnel.on("error", () =>
    say("⚠ cloudflared not found. Install it (winget install Cloudflare.cloudflared) for a public link."),
  );
  let shown = false;
  let log = "";
  const watch = (chunk) => {
    log = (log + String(chunk)).slice(-4000);
    // The quick-tunnel address; "api.trycloudflare.com" (Cloudflare's own API) appears in error messages.
    const m = /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/.exec(String(chunk));
    if (m && !shown) {
      shown = true;
      console.log(`\n  🌍 Public link (works from anywhere, keep this window open): ${m[0]}\n`);
      // The link changes on every start: keep the current one in a file too (gitignored).
      writeFileSync(path.join(repoRoot, "public-url.txt"), `${m[0]}\n`);
      if (isProxySetUp()) void updateVercel(m[0]);
    }
  };
  tunnel.stdout.on("data", watch);
  tunnel.stderr.on("data", watch);
  // cloudflared exits when Cloudflare refuses a new quick tunnel (e.g. too many in a short time): retry.
  tunnel.on("exit", () => {
    if (shown || serverExited) return;
    const wait = Math.min(60, 10 * attempt);
    const reason = /429|Too Many Requests/i.test(log) ? "Cloudflare says too many new links — " : "";
    say(`⚠ couldn't open the public link (${reason}retrying in ${wait} s)…`);
    setTimeout(() => startTunnel(attempt + 1), wait * 1000);
  });
  server.on("exit", () => tunnel.kill());
  for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => tunnel.kill(sig));
}
