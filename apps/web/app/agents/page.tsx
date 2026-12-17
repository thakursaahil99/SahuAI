import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AgentsView } from "@/components/agents/agents-view";
import { SetupNeeded } from "@/components/setup-needed";
import { listMyAgents, toAgentInfo } from "@/lib/agents/repo";
import { getCurrentUser, isAuthConfigured } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { listKnowledgeBases } from "@/lib/rag/repo";

export const metadata: Metadata = { title: "Agents · Sahu AI" };
export const dynamic = "force-dynamic";

/** 🤖 Custom Sahu Agents: gallery + builder (Phase 16). */
export default async function AgentsPage() {
  if (!isAuthConfigured()) return <SetupNeeded />;
  const user = await getCurrentUser();
  if (!user) redirect(`/api/auth/refresh?next=${encodeURIComponent("/agents")}`);
  const db = getDb();
  const [agents, kbs] = await Promise.all([listMyAgents(db, user.id), listKnowledgeBases(db, user.id)]);
  return <AgentsView initialAgents={agents.map((a) => toAgentInfo(a, user.id))} knowledgeBases={kbs.map((k) => ({ id: k.id, name: k.name }))} />;
}
