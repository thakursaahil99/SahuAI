import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { AdminView } from "@/components/admin/admin-view";
import { SetupNeeded } from "@/components/setup-needed";
import { settingsDefaults } from "@/lib/admin/guard";
import { getAppSettings } from "@/lib/admin/settings";
import { getOverview } from "@/lib/admin/stats";
import { toPublicUser } from "@/lib/auth/service";
import { getCurrentUser, isAuthConfigured } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";

export const metadata: Metadata = { title: "Admin · Sahu AI", robots: { index: false } };
export const dynamic = "force-dynamic";

/** Admin dashboard (build prompt §4.7). Non-admins get a plain 404. */
export default async function AdminPage() {
  if (!isAuthConfigured()) return <SetupNeeded />;
  const user = await getCurrentUser();
  if (!user) redirect(`/api/auth/refresh?next=${encodeURIComponent("/admin")}`);
  if (user.role !== "admin") notFound();

  const db = getDb();
  const overview = await getOverview(db, {
    timeZone: getEnv().APP_TIMEZONE,
    settings: await getAppSettings(db, settingsDefaults()),
  });
  return <AdminView me={toPublicUser(user)} initialOverview={overview} />;
}
