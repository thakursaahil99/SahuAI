import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";

/**
 * "No-Docker" database mode: DATABASE_URL=pglite:./data/pgdata
 *
 * PGlite is real Postgres (with pgvector) compiled to WebAssembly and running
 * inside the Next.js server process, storing its data in a normal folder. No
 * Postgres server, no Docker, nothing to install. Good for one machine and a
 * handful of users; for a public deployment use a real Postgres URL.
 *
 * Only ONE process may open the folder at a time (a second one would corrupt
 * it), so we hold a lock file next to it with our pid.
 */

const PREFIX = "pglite:";

export function isPgliteUrl(url: string | undefined): url is string {
  return Boolean(url?.startsWith(PREFIX));
}

/** "pglite:./data/pgdata" → absolute folder path (relative paths are resolved from the app's cwd, like UPLOAD_DIR). */
export function pgliteDataDir(url: string): string {
  const dir = url.slice(PREFIX.length).replace(/^\/\/(?=[A-Za-z]:|\/)/, "").trim();
  if (!dir) throw new Error("DATABASE_URL=pglite: needs a folder, e.g. pglite:./data/pgdata");
  return path.resolve(process.cwd(), dir);
}

/** Another process (usually a second Sahu AI server) already has the database folder open. */
export class DatabaseLockedError extends Error {
  constructor(
    readonly dataDir: string,
    readonly ownerPid: number,
  ) {
    super(
      `The database folder ${dataDir} is already open in another process (pid ${ownerPid}). ` +
        "Only one Sahu AI server can use a pglite: database at a time — stop the other one, " +
        "or give this one its own DATABASE_URL=pglite:<another folder>.",
    );
    this.name = "DatabaseLockedError";
  }
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM"; // exists, owned by someone else
  }
}

function acquireLock(dataDir: string): void {
  const lock = `${dataDir}.lock`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(lock, "wx");
      writeFileSync(fd, String(process.pid));
      closeSync(fd);
      const release = () => rmSync(lock, { force: true });
      process.once("exit", release);
      for (const sig of ["SIGINT", "SIGTERM"] as const) {
        process.once(sig, () => {
          release();
          process.exit(130);
        });
      }
      return;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      const owner = Number(readFileSync(lock, "utf8").trim());
      if (owner === process.pid) return;
      if (Number.isInteger(owner) && owner > 0 && pidAlive(owner)) {
        throw new DatabaseLockedError(dataDir, owner);
      }
      rmSync(lock, { force: true }); // stale lock from a crashed process
    }
  }
}

const g = globalThis as unknown as { __sahuPglite?: { url: string; client: PGlite } };

/**
 * The single PGlite instance for this process (kept on globalThis so dev
 * hot-reload and instrumentation.ts share it instead of opening the folder twice).
 */
export function getPgliteClient(url: string): PGlite {
  if (g.__sahuPglite) {
    if (g.__sahuPglite.url !== url) throw new Error("DATABASE_URL changed while the server was running — restart it");
    return g.__sahuPglite.client;
  }
  const dataDir = pgliteDataDir(url);
  mkdirSync(path.dirname(dataDir), { recursive: true });
  acquireLock(dataDir);
  const client = new PGlite(dataDir, { extensions: { vector } });
  g.__sahuPglite = { url, client };
  return client;
}
