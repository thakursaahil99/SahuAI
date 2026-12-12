import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SettingsView } from "@/components/settings/settings-view";
import { SetupNeeded } from "@/components/setup-needed";
import { resolveSettings } from "@/lib/account/service";
import { toPublicUser } from "@/lib/auth/service";
import { getCurrentUser, isAuthConfigured } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { listMemories, toMemoryItem } from "@/lib/memory/repo";
import { isSearchConfigured } from "@/lib/search";

export const metadata: Metadata = { title: "Settings · Sahu AI" };
export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  if (!isAuthConfigured()) return <SetupNeeded />;

  const user = await getCurrentUser();
  // Expired access token → renew via the refresh cookie, then come back (or go to /login).
  if (!user) redirect(`/api/auth/refresh?next=${encodeURIComponent("/settings")}`);

  const memories = (await listMemories(getDb(), user.id)).map(toMemoryItem);
  return (
    <SettingsView
      user={toPublicUser(user)}
      initialSettings={resolveSettings(user.settings)}
      initialMemories={memories}
      features={{ search: isSearchConfigured() }}
    />
  );
}
