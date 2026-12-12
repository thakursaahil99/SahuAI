import "server-only";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { getEnv } from "@/lib/env";
import { getPgliteClient, isPgliteUrl } from "./pglite";
import * as schema from "./schema";
import type { Db } from "./types";

/**
 * Single shared Postgres connection pool (postgres.js) + Drizzle on top of it.
 *
 * Stored on globalThis so Next.js dev hot-reload does not open a new pool on
 * every file save.
 */
type Sql = ReturnType<typeof postgres>;

const globalForDb = globalThis as unknown as { __sahuSql?: Sql; __sahuDb?: Db };

export class DatabaseNotConfiguredError extends Error {
  constructor() {
    super("DATABASE_URL is not set — see .env.example");
    this.name = "DatabaseNotConfiguredError";
  }
}

export function isDatabaseConfigured(): boolean {
  return Boolean(getEnv().DATABASE_URL);
}

/** True when DATABASE_URL=pglite:<folder> (embedded Postgres, no server — see ./pglite.ts). */
export function isEmbeddedDatabase(): boolean {
  return isPgliteUrl(getEnv().DATABASE_URL);
}

export function getSql(): Sql {
  if (!globalForDb.__sahuSql) {
    const url = getEnv().DATABASE_URL;
    if (!url) throw new DatabaseNotConfiguredError();
    if (isPgliteUrl(url)) throw new Error("getSql() is not available with a pglite: database — use getDb()");
    globalForDb.__sahuSql = postgres(url, {
      max: 10,
      connect_timeout: 5,
      idle_timeout: 30,
      // Keep startup quiet; NOTICE lines like "extension already exists" are noise.
      onnotice: () => {},
    });
  }
  return globalForDb.__sahuSql;
}

export function getDb(): Db {
  if (!globalForDb.__sahuDb) {
    const url = getEnv().DATABASE_URL;
    if (!url) throw new DatabaseNotConfiguredError();
    globalForDb.__sahuDb = isPgliteUrl(url)
      ? (drizzlePglite(getPgliteClient(url), { schema }) as unknown as Db)
      : (drizzle(getSql(), { schema }) as unknown as Db);
  }
  return globalForDb.__sahuDb;
}
