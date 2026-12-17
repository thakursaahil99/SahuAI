/**
 * Runs once when the Next.js server starts (dev and production).
 * Applies pending database migrations so `docker compose up` needs no extra step.
 */
export async function register() {
  // The import must sit inside a positive `=== "nodejs"` block (not after an early return):
  // Next compiles this file for the Edge runtime too, and only a constant-false branch lets
  // webpack drop the node-only migrator (node:crypto) from that bundle.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { runMigrations } = await import("./lib/db/migrate");
    const migrated = await migrateOnStartup(runMigrations);
    // Background jobs (Phase 13+): resume what a restart interrupted.
    if (migrated) {
      const { startJobs } = await import("./lib/jobs/start");
      await startJobs().catch((err: unknown) => console.error("[jobs] couldn't start:", err));
    }
  }
}

async function migrateOnStartup(runMigrations: (databaseUrl: string) => Promise<void>): Promise<boolean> {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    console.warn("[db] DATABASE_URL is not set — login and saved chats won't work (see .env.example)");
    return false;
  }

  // Postgres may still be starting (first boot, dev). Retry a few times, then give up loudly.
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      await runMigrations(url);
      console.log("[db] migrations up to date ✅");
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (err instanceof Error && err.name === "DatabaseLockedError") {
        // Retrying won't help: another Sahu AI server owns the embedded database.
        console.error(`[db] ❌ ${msg}\n[db] This server can't log anyone in. Use the one that's already running, or stop it first.`);
        return false;
      }
      console.error(`[db] migration attempt ${attempt}/5 failed: ${msg}`);
      if (attempt < 5) await new Promise((r) => setTimeout(r, attempt * 2000));
    }
  }
  console.error("[db] ❌ migrations didn't run — is Postgres running? Run them manually with `pnpm --filter @sahu/web db:migrate`");
  return false;
}
