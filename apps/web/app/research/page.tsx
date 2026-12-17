import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ResearchList } from "@/components/research/research-view";
import { SetupNeeded } from "@/components/setup-needed";
import { getCurrentUser, isAuthConfigured } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { listResearch, toResearchDto } from "@/lib/research/repo";
import { isSearchConfigured } from "@/lib/search";

export const metadata: Metadata = { title: "Deep Research · Sahu AI" };
export const dynamic = "force-dynamic";

/** Phase 13: background research reports. */
export default async function ResearchPage() {
  if (!isAuthConfigured()) return <SetupNeeded />;
  const user = await getCurrentUser();
  if (!user) redirect(`/api/auth/refresh?next=${encodeURIComponent("/research")}`);
  const rows = await listResearch(getDb(), user.id);
  return (
    <ResearchList
      initialJobs={rows.map((j) => toResearchDto(j, false))}
      perDay={getEnv().RESEARCH_PER_DAY}
      searchEnabled={isSearchConfigured()}
    />
  );
}
