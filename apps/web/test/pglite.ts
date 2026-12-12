import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";

/**
 * A fresh, real Postgres (PGlite = Postgres compiled to WASM, in-process) with
 * our actual migrations applied. Lets DB tests run with `pnpm test` alone, no
 * Docker needed.
 */
export async function createTestDb(): Promise<{ db: Db; close: () => Promise<void> }> {
  const client = new PGlite({ extensions: { vector } }); // pgvector for Phase 4 RAG
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: path.join(__dirname, "..", "drizzle") });
  return { db: db as unknown as Db, close: () => client.close() };
}
