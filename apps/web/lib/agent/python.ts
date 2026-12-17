import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";

/**
 * 🐍 run_python sandbox (build prompt §14.2), without Docker: Pyodide (Python compiled to
 * WebAssembly) in a separate Node process with Node's permission model on. See
 * sandbox/python-runner.mjs for what's locked inside.
 *
 * Why a separate process: inside Node, Pyodide's os.system() reaches the host's
 * child_process, and its `js` module reaches all of Node. The permission model
 * (no child processes, no file writes, no workers, no eval) and a hard kill keep a
 * misbehaving script contained even if the in-Python lockdown were bypassed.
 *
 * One run at a time (it's CPU and memory heavy). Limits: run time (default 10 s, the
 * timer starts after packages load), memory (watchdog kills the process), output size.
 */

export interface PythonFile {
  name: string;
  bytes: Uint8Array;
}

export interface PythonRunResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  /** Python error (last lines of the traceback), timeout or crash reason. */
  error?: string;
  /** repr of the last expression, like a notebook cell. */
  value?: string;
  /** matplotlib figures as base64 PNG. */
  images: string[];
  /** Files the code wrote to /out (binary ones as base64). */
  files: { name: string; content: string; encoding?: "base64" }[];
}

export interface PythonSandboxOptions {
  runTimeoutMs?: number;
  /** Package downloads on first use can be slow. */
  loadTimeoutMs?: number;
  memoryMb?: number;
  /** Paths, for tests and unusual layouts. Default: <cwd>/node_modules/pyodide etc. */
  pyodideDir?: string;
  runnerPath?: string;
  cacheDir?: string;
}

export function locatePyodide(cwd = process.cwd()): { pyodideDir: string; runnerPath: string } | null {
  const dir = path.join(cwd, "node_modules", "pyodide");
  const runnerPath = path.join(cwd, "sandbox", "python-runner.mjs");
  if (!existsSync(path.join(dir, "pyodide.mjs")) || !existsSync(runnerPath)) return null;
  return { pyodideDir: realpathSync(dir), runnerPath };
}

/** Node flags that lock the child down. Exported for tests. */
export function sandboxArgs(p: { pyodideDir: string; runnerPath: string; cacheDir: string; memoryMb: number }): string[] {
  const posix = (s: string) => s.replace(/\\/g, "/");
  return [
    "--permission",
    `--allow-fs-read=${posix(p.pyodideDir)}/*`,
    `--allow-fs-read=${posix(path.dirname(p.runnerPath))}/*`,
    `--allow-fs-read=${posix(p.cacheDir)}/*`,
    `--allow-fs-write=${posix(p.cacheDir)}/*`,
    "--disallow-code-generation-from-strings",
    `--max-old-space-size=${Math.min(512, p.memoryMb)}`,
    p.runnerPath,
    p.pyodideDir,
    p.cacheDir,
  ];
}

/** Resident memory of a process in MB, or null if it can't be read. */
function processMemoryMb(pid: number): Promise<number | null> {
  if (process.platform === "linux") {
    try {
      const m = /VmRSS:\s+(\d+)\s+kB/.exec(readFileSync(`/proc/${pid}/status`, "utf8"));
      return Promise.resolve(m ? Number(m[1]) / 1024 : null);
    } catch {
      return Promise.resolve(null);
    }
  }
  if (process.platform === "win32") {
    return new Promise((resolve) => {
      execFile("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { windowsHide: true, timeout: 2000 }, (err, out) => {
        const kb = err ? null : /"([\d.,\s]+) K"/.exec(String(out))?.[1]?.replace(/[^\d]/g, "");
        resolve(kb ? Number(kb) / 1024 : null);
      });
    });
  }
  return Promise.resolve(null);
}

let chain: Promise<unknown> = Promise.resolve();

export function runPython(code: string, files: PythonFile[], signal: AbortSignal, opts: PythonSandboxOptions = {}): Promise<PythonRunResult> {
  const run = chain.then(() => runOnce(code, files, signal, opts));
  chain = run.catch(() => undefined);
  return run;
}

function runOnce(code: string, files: PythonFile[], signal: AbortSignal, opts: PythonSandboxOptions): Promise<PythonRunResult> {
  const located = opts.pyodideDir && opts.runnerPath ? { pyodideDir: opts.pyodideDir, runnerPath: opts.runnerPath } : locatePyodide();
  const fail = (error: string): PythonRunResult => ({ ok: false, stdout: "", stderr: "", error, images: [], files: [] });
  if (!located) return Promise.resolve(fail("The Python sandbox isn't installed on this server."));
  if (signal.aborted) return Promise.resolve(fail("Cancelled."));

  const cacheDir = opts.cacheDir ?? path.join(process.cwd(), "data", "pyodide-cache");
  mkdirSync(cacheDir, { recursive: true });
  const memoryMb = opts.memoryMb ?? 1024;
  const runTimeoutMs = opts.runTimeoutMs ?? 10_000;
  const loadTimeoutMs = opts.loadTimeoutMs ?? 120_000;

  return new Promise((resolve) => {
    // Minimal environment: none of the server's secrets reach the child.
    const env: NodeJS.ProcessEnv = { NODE_ENV: "production" };
    for (const k of ["SYSTEMROOT", "SystemRoot", "PATH", "Path", "TEMP", "TMP", "HOME"]) if (process.env[k]) env[k] = process.env[k];
    const child = spawn(process.execPath, sandboxArgs({ ...located, cacheDir, memoryMb }), {
      env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    let settled = false;
    let stdoutBuf = "";
    let stderrBuf = "";
    let timer: NodeJS.Timeout | undefined;
    let memTimer: NodeJS.Timeout | undefined;

    const finish = (r: PythonRunResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(memTimer);
      signal.removeEventListener("abort", onAbort);
      if (child.exitCode === null) child.kill("SIGKILL");
      resolve(r);
    };
    const onAbort = () => finish(fail("Cancelled."));
    signal.addEventListener("abort", onAbort, { once: true });

    timer = setTimeout(() => finish(fail(`Loading Python took longer than ${Math.round(loadTimeoutMs / 1000)} s.`)), loadTimeoutMs);
    memTimer = setInterval(() => {
      if (!child.pid) return;
      void processMemoryMb(child.pid).then((mb) => {
        if (mb !== null && mb > memoryMb) finish(fail(`The code used more than ${memoryMb} MB of memory and was stopped.`));
      });
    }, 500);

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdoutBuf += chunk;
      let nl: number;
      while ((nl = stdoutBuf.indexOf("\n")) !== -1) {
        const line = stdoutBuf.slice(0, nl).trim();
        stdoutBuf = stdoutBuf.slice(nl + 1);
        if (!line) continue;
        let msg: { ready?: boolean; result?: PythonRunResult };
        try {
          msg = JSON.parse(line) as typeof msg;
        } catch {
          continue;
        }
        if (msg.ready) {
          clearTimeout(timer);
          timer = setTimeout(
            () => finish(fail(`The code ran longer than ${Math.round(runTimeoutMs / 1000)} s and was stopped.`)),
            runTimeoutMs,
          );
        } else if (msg.result) {
          finish(msg.result);
        }
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      if (stderrBuf.length < 4000) stderrBuf += chunk;
    });
    child.on("error", (err) => finish(fail(`The sandbox couldn't start: ${err.message}`)));
    child.on("exit", () => {
      if (settled) return;
      const denied = /ERR_ACCESS_DENIED/.test(stderrBuf) ? " (it tried something the sandbox doesn't allow)" : "";
      finish(fail(`The sandbox stopped unexpectedly${denied}.`));
    });

    child.stdin.end(
      JSON.stringify({ code, files: files.map((f) => ({ name: f.name, base64: Buffer.from(f.bytes).toString("base64") })) }),
    );
  });
}
