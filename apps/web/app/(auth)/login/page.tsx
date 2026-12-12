import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth/auth-form";
import { SetupNeeded } from "@/components/setup-needed";
import { safeNextPath } from "@/lib/auth/cookies";
import { getCurrentUser, isAuthConfigured } from "@/lib/auth/session";
import { settingsDefaults } from "@/lib/admin/guard";
import { getAppSettings } from "@/lib/admin/settings";
import { getDb } from "@/lib/db/client";

export const metadata: Metadata = { title: "Login · Sahu AI" };
export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  if (!isAuthConfigured()) return <SetupNeeded />;
  const next = safeNextPath((await searchParams).next);
  if (await getCurrentUser()) redirect(next);
  const { signupMode } = await getAppSettings(getDb(), settingsDefaults());
  return <AuthForm mode="login" next={next} signupMode={signupMode} />;
}
