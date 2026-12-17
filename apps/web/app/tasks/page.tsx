import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SetupNeeded } from "@/components/setup-needed";
import { TasksView } from "@/components/tasks/tasks-view";
import { getCurrentUser, isAuthConfigured } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { listScheduleRuns, listSchedules, toScheduleDto } from "@/lib/schedules/repo";

export const metadata: Metadata = { title: "Scheduled tasks · Sahu AI" };
export const dynamic = "force-dynamic";

/** ⏰ Scheduled tasks (Phase 16). */
export default async function TasksPage() {
  if (!isAuthConfigured()) return <SetupNeeded />;
  const user = await getCurrentUser();
  if (!user) redirect(`/api/auth/refresh?next=${encodeURIComponent("/tasks")}`);
  const db = getDb();
  const [rows, runs] = await Promise.all([listSchedules(db, user.id), listScheduleRuns(db, user.id, 20)]);
  return (
    <TasksView
      initialSchedules={rows.map(toScheduleDto)}
      runs={runs.map((r) => ({ id: r.id, title: r.title, status: r.status, createdAt: r.createdAt.toISOString() }))}
      defaultTimeZone={getEnv().APP_TIMEZONE}
    />
  );
}
