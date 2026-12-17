import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ImageStudio } from "@/components/images/image-studio";
import { SetupNeeded } from "@/components/setup-needed";
import { getCurrentUser, isAuthConfigured } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { getModelSetup } from "@/lib/llm";

export const metadata: Metadata = { title: "Images · Sahu AI" };
export const dynamic = "force-dynamic";

/** 🎨 Image generation (Phase 14). Hidden (404) on servers without a working GPU image service. */
export default async function ImagesPage() {
  if (!isAuthConfigured()) return <SetupNeeded />;
  const user = await getCurrentUser();
  if (!user) redirect(`/api/auth/refresh?next=${encodeURIComponent("/images")}`);
  const { capabilities } = await getModelSetup(getDb());
  if (!capabilities.features.imageGeneration.available) notFound();
  return <ImageStudio detail={capabilities.features.imageGeneration.detail} />;
}
