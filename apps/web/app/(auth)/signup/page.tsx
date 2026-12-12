import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth/auth-form";
import { SetupNeeded } from "@/components/setup-needed";
import { safeNextPath } from "@/lib/auth/cookies";
import { getCurrentUser, isAuthConfigured } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { users } from "@/lib/db/schema";
import { settingsDefaults } from "@/lib/admin/guard";
import { getAppSettings } from "@/lib/admin/settings";

export const metadata: Metadata = { title: "Signup · Sahu AI" };
export const dynamic = "force-dynamic";

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  if (!isAuthConfigured()) return <SetupNeeded />;
  const next = safeNextPath((await searchParams).next);
  if (await getCurrentUser()) redirect(next);

  // Is this the very first account (→ admin, allowed even when signups are closed)?
  const anyUser = await getDb().select({ id: users.id }).from(users).limit(1);
  const { signupMode } = await getAppSettings(getDb(), settingsDefaults());
  return <AuthForm mode="signup" next={next} signupMode={signupMode} firstUser={anyUser.length === 0} />;
}
