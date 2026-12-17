import { lt } from "drizzle-orm";
import { guardEvents } from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";
import { setGuardSink } from "./events";

const KEEP_DAYS = 90;

/** Saves guardrail events for the admin. Old entries are deleted after 90 days. */
export function installGuardLog(getDb: () => Db): void {
  let lastClean = 0;
  // A page read in several passages or asked about twice shouldn't fill the log.
  const recent = new Map<string, number>();
  setGuardSink((e) => {
    const now = Date.now();
    if (e.kind === "injection") {
      const key = `${e.origin}|${e.excerpt}`;
      if (now - (recent.get(key) ?? 0) < 60 * 60_000) return;
      if (recent.size > 500) recent.clear();
      recent.set(key, now);
    }
    void (async () => {
      const db = getDb();
      await db.insert(guardEvents).values({ kind: e.kind, category: e.category, by: e.by, userId: e.userId ?? null, excerpt: e.excerpt ?? null, origin: e.origin ?? null });
      if (now - lastClean > 24 * 60 * 60_000) {
        lastClean = now;
        await db.delete(guardEvents).where(lt(guardEvents.createdAt, new Date(now - KEEP_DAYS * 24 * 60 * 60_000)));
      }
    })().catch((err: unknown) => console.error("[guard] couldn't save event:", err instanceof Error ? err.message : err));
  });
}
