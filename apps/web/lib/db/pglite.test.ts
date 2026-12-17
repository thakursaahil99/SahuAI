import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, describe, expect, it } from "vitest";
import { runMigrations } from "./migrate";
import { getPgliteClient, isPgliteUrl, pgliteDataDir } from "./pglite";

describe("pglite: embedded database mode", () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "sahu-pglite-"));
  const url = `pglite:${path.join(tmp, "pgdata")}`;

  afterAll(async () => {
    await getPgliteClient(url).close();
    rmSync(tmp, { recursive: true, force: true });
  });

  it("recognises pglite URLs and resolves the folder", () => {
    expect(isPgliteUrl("pglite:./data/pgdata")).toBe(true);
    expect(isPgliteUrl("postgres://u:p@localhost:5432/sahu")).toBe(false);
    expect(isPgliteUrl(undefined)).toBe(false);
    expect(pgliteDataDir("pglite:./data/pgdata")).toBe(path.resolve(process.cwd(), "data/pgdata"));
    expect(() => pgliteDataDir("pglite:")).toThrow(/needs a folder/);
  });

  it("applies every migration (incl. pgvector) into a folder and holds a lock", async () => {
    await runMigrations(url);
    const client = getPgliteClient(url);
    expect(getPgliteClient(url)).toBe(client); // one instance per process
    const db = drizzle(client);
    const ext = await db.execute(sql`select extversion from pg_extension where extname = 'vector'`);
    expect((ext.rows[0] as { extversion: string }).extversion).toMatch(/^\d/);
    const tables = await db.execute(sql`select count(*)::int as n from information_schema.tables where table_name in ('users','chunks','app_settings')`);
    expect((tables.rows[0] as { n: number }).n).toBe(3);
    // Running again is a no-op.
    await runMigrations(url);

    const lock = `${path.join(tmp, "pgdata")}.lock`;
    expect(existsSync(lock)).toBe(true);
    expect(readFileSync(lock, "utf8").trim()).toBe(String(process.pid));
  }, 120_000); // writes a whole database to disk: slow when all test files run at once
});
