import path from "node:path";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { getPgliteClient, isPgliteUrl } from "./pglite";

/**
 * Applies pending SQL migrations from ./drizzle. Called once on server start
 * (instrumentation.ts). Uses its own single connection so the app pool is
 * untouched. Safe to run repeatedly: applied migrations are tracked in the
 * drizzle.__drizzle_migrations table.
 *
 * cwd is apps/web both in `pnpm dev` and in the Docker standalone server.
 */
export const MIGRATIONS_FOLDER = path.join(process.cwd(), "drizzle");

export async function runMigrations(databaseUrl: string): Promise<void> {
  if (isPgliteUrl(databaseUrl)) {
    // Embedded mode: migrate through the same PGlite instance the app uses (never open the folder twice).
    const { drizzle: drizzlePglite } = await import("drizzle-orm/pglite");
    const { migrate: migratePglite } = await import("drizzle-orm/pglite/migrator");
    await migratePglite(drizzlePglite(getPgliteClient(databaseUrl)), { migrationsFolder: MIGRATIONS_FOLDER });
    return;
  }
  const sql = postgres(databaseUrl, { max: 1, connect_timeout: 10, onnotice: () => {} });
  try {
    await migrate(drizzle(sql), { migrationsFolder: MIGRATIONS_FOLDER });
  } finally {
    await sql.end({ timeout: 5 });
  }
}
