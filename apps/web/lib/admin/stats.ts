import { and, count, eq, gte, isNotNull, isNull, sql } from "drizzle-orm";
import type { AdminOverview, AppSettingsDto, DailyPoint } from "@sahu/shared";
import { usageDate } from "@/lib/conversations/repo";
import { conversations, documents, messages, usageDaily, users } from "@/lib/db/schema";
import type { Db } from "@/lib/db/types";

/** Usage numbers for the admin dashboard (build prompt §4.7). Read-only, server-wide. */

/** "2026-12-11" minus n days, as a calendar date (no time zone drift). */
export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** One point per day from `from` to `to` (inclusive), zero-filled. */
export function fillDays(from: string, to: string, rows: Map<string, Omit<DailyPoint, "date">>): DailyPoint[] {
  const out: DailyPoint[] = [];
  for (let d = from; d <= to; d = shiftDate(d, 1)) {
    out.push({ date: d, ...(rows.get(d) ?? { messages: 0, activeUsers: 0 }) });
  }
  return out;
}

/** postgres-js returns rows as an array, PGlite as `{ rows }`. */
function rowsOf<T>(result: unknown): T[] {
  return (Array.isArray(result) ? result : ((result as { rows?: T[] }).rows ?? [])) as T[];
}

export async function getOverview(
  db: Db,
  opts: { now?: Date; timeZone: string; days?: number; settings: AppSettingsDto },
): Promise<AdminOverview> {
  const now = opts.now ?? new Date();
  const days = opts.days ?? 14;
  const today = usageDate(now, opts.timeZone);
  const from = shiftDate(today, -(days - 1));

  const [[u], [a], [c], [m], [d]] = await Promise.all([
    db.select({ n: count() }).from(users),
    db.select({ n: count() }).from(users).where(eq(users.role, "admin")),
    db.select({ n: count() }).from(conversations).where(isNull(conversations.deletedAt)),
    db.select({ n: count() }).from(messages),
    db.select({ n: count() }).from(documents),
  ]);

  // Messages per day + how many people chatted that day (from the quota table, already in the app time zone).
  const dailyRows = await db
    .select({
      date: usageDaily.date,
      messages: sql<string>`coalesce(sum(${usageDaily.messages}), 0)`,
      activeUsers: sql<string>`count(*) filter (where ${usageDaily.messages} > 0)`,
    })
    .from(usageDaily)
    .where(gte(usageDaily.date, from))
    .groupBy(usageDaily.date);
  const daily = fillDays(
    from,
    today,
    new Map(dailyRows.map((r) => [String(r.date), { messages: Number(r.messages), activeUsers: Number(r.activeUsers) }])),
  );

  // Speed of answers over the last 7 days.
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
  const [perf] = await db
    .select({
      answers: count(),
      avgLatency: sql<string | null>`avg(${messages.latencyMs})`,
      tokensOut: sql<string | null>`sum(${messages.tokensOut})`,
      latencyTotal: sql<string | null>`sum(${messages.latencyMs}) filter (where ${messages.tokensOut} is not null)`,
    })
    .from(messages)
    .where(and(eq(messages.role, "assistant"), gte(messages.createdAt, weekAgo), isNotNull(messages.latencyMs)));
  const latencyTotal = Number(perf?.latencyTotal ?? 0);
  const tokensOut = Number(perf?.tokensOut ?? 0);

  const [fb] = await db
    .select({
      up: sql<string>`count(*) filter (where ${messages.feedback} = 1)`,
      down: sql<string>`count(*) filter (where ${messages.feedback} = -1)`,
    })
    .from(messages);
  const [consent] = await db
    .select({ n: count() })
    .from(users)
    .where(sql`(${users.settings} ->> 'trainingConsent') = 'true'`);

  let dbSizeBytes: number | null = null;
  try {
    const [row] = rowsOf<{ size: string | number }>(await db.execute(sql`select pg_database_size(current_database()) as size`));
    dbSizeBytes = row ? Number(row.size) : null;
  } catch {
    dbSizeBytes = null; // not available (e.g. restricted role)
  }

  return {
    totals: {
      users: u?.n ?? 0,
      admins: a?.n ?? 0,
      conversations: c?.n ?? 0,
      messages: m?.n ?? 0,
      documents: d?.n ?? 0,
    },
    daily,
    performance: {
      answers: perf?.answers ?? 0,
      avgLatencyMs: perf?.avgLatency == null ? null : Math.round(Number(perf.avgLatency)),
      tokensPerSec: latencyTotal > 0 ? Math.round((tokensOut / (latencyTotal / 1000)) * 10) / 10 : null,
    },
    feedback: { up: Number(fb?.up ?? 0), down: Number(fb?.down ?? 0), consentingUsers: consent?.n ?? 0 },
    dbSizeBytes,
    settings: opts.settings,
  };
}
