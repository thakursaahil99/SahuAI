import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ResearchDetail } from "@/components/research/research-view";
import { SetupNeeded } from "@/components/setup-needed";
import { getCurrentUser, isAuthConfigured } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { getResearch, toResearchDto } from "@/lib/research/repo";

export const metadata: Metadata = { title: "Research report · Sahu AI" };
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ResearchReportPage({ params }: { params: Promise<{ id: string }> }) {
  if (!isAuthConfigured()) return <SetupNeeded />;
  const { id } = await params;
  const user = await getCurrentUser();
  if (!user) redirect(`/api/auth/refresh?next=${encodeURIComponent(`/research/${id}`)}`);
  if (!UUID.test(id)) notFound();
  const job = await getResearch(getDb(), user.id, id);
  if (!job) notFound();
  return <ResearchDetail initialJob={toResearchDto(job)} />;
}
