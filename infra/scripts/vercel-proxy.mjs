#!/usr/bin/env node
/**
 * A permanent address for a home server: https://sahu-ai.vercel.app → the current Cloudflare link.
 *
 * Vercel can't run Sahu AI (no AI model, no lasting disk), so nothing of the app is deployed there:
 * the project is one routing rule that passes every request on to this PC. The Cloudflare quick-tunnel
 * link changes on every start; start-local.mjs --public calls pointVercelAt() then, so the Vercel
 * address always follows.
 *
 * One-time setup (needs `npm i -g vercel` and `vercel login`):
 *   node infra/scripts/vercel-proxy.mjs setup [project-name]
 * Afterwards share-sahu.cmd does the rest. To stop using it: delete the .vercel-proxy folder
 * (and the project on vercel.com).
 *
 * .vercel-proxy/ is git-ignored: it holds a secret that tells the app a request really came through
 * this proxy, so it can trust the visitor IP Vercel reports (login rate limits).
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const dir = path.join(repoRoot, ".vercel-proxy");
const secretFile = path.join(dir, "secret.txt"); // not uploaded, see .vercelignore below
const addressFile = path.join(dir, "address.txt");

export const isProxySetUp = () => existsSync(path.join(dir, ".vercel", "project.json")) && existsSync(secretFile);
export const proxySecret = () => (isProxySetUp() ? readFileSync(secretFile, "utf8").trim() : "");

/** Routing rule: everything → the tunnel, with the secret added on the way. */
export function proxyConfig(tunnelUrl, secret) {
  if (!/^https:\/\/[a-z0-9.-]+$/.test(tunnelUrl)) throw new Error(`not an https address: ${tunnelUrl}`);
  return {
    framework: null,
    routes: [
      {
        src: "/(.*)",
        dest: `${tunnelUrl}/$1`,
        transforms: [{ type: "request.headers", op: "set", target: { key: "x-sahu-proxy" }, args: secret }],
      },
    ],
  };
}

function vercel(args) {
  return new Promise((resolve, reject) => {
    // One string + shell: vercel is a .cmd on Windows. Nothing user-supplied except the checked project name.
    const p = spawn(`vercel ${args}`, { cwd: dir, shell: true, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("error", reject);
    p.on("exit", (code) => (code === 0 ? resolve(out) : reject(new Error(out.trim().split("\n").slice(-6).join("\n") || `vercel exited with ${code}`))));
  });
}

/** Deploys the rule for this tunnel link. Returns the permanent address. */
export async function pointVercelAt(tunnelUrl) {
  writeFileSync(path.join(dir, "vercel.json"), `${JSON.stringify(proxyConfig(tunnelUrl, proxySecret()), null, 2)}\n`);
  writeFileSync(path.join(dir, ".vercelignore"), "secret.txt\naddress.txt\n.env*\n");
  const out = await vercel("deploy --prod --yes");
  const { projectName } = JSON.parse(readFileSync(path.join(dir, ".vercel", "project.json"), "utf8"));
  const alias = /Aliased:?\s+(https:\/\/\S+?\.vercel\.app)/i.exec(out)?.[1] ?? (projectName ? `https://${projectName}.vercel.app` : null);
  if (alias) writeFileSync(addressFile, `${alias}\n`);
  return alias;
}

async function setup(name) {
  if (!/^[a-z0-9][a-z0-9-]{1,50}$/.test(name)) throw new Error("project name: small letters, digits and - only");
  mkdirSync(dir, { recursive: true });
  if (!existsSync(secretFile)) writeFileSync(secretFile, `${randomBytes(32).toString("hex")}\n`);
  await vercel(`project add ${name}`).catch((err) => {
    if (!/already exists/i.test(err.message)) throw err;
  });
  await vercel(`link --yes --project ${name}`);
  console.log(`[sahu] Vercel project "${name}" is ready. Start share-sahu.cmd (again): it will use this address.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] !== "setup") {
    console.log("Usage: node infra/scripts/vercel-proxy.mjs setup [project-name]");
    process.exit(1);
  }
  await setup(process.argv[3] ?? "sahu-ai").catch((err) => {
    console.error(`[sahu] ✖ ${err.message}`);
    process.exit(1);
  });
}
