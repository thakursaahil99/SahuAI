import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AGENT_TOOL_ICONS } from "@sahu/shared";
import { SetupNeeded } from "@/components/setup-needed";
import { getAgentByShareToken } from "@/lib/agents/repo";
import { getCurrentUser, isAuthConfigured } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";

export const metadata: Metadata = { title: "Shared agent · Sahu AI", robots: { index: false } };
export const dynamic = "force-dynamic";

/** A Sahu Agent someone shared by link (inside the app: you need an account). Instructions stay private. */
export default async function SharedAgentPage({ params }: { params: Promise<{ token: string }> }) {
  if (!isAuthConfigured()) return <SetupNeeded />;
  const { token } = await params;
  const user = await getCurrentUser();
  if (!user) redirect(`/api/auth/refresh?next=${encodeURIComponent(`/agents/s/${token}`)}`);
  const agent = await getAgentByShareToken(getDb(), token);
  if (!agent) notFound();
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-5 px-4 text-center">
      <span aria-hidden className="grid size-20 place-items-center rounded-3xl bg-primary/15 text-5xl ring-1 ring-primary/30">
        {agent.emoji}
      </span>
      <div>
        <h1 className="text-2xl font-semibold">{agent.name}</h1>
        {agent.description && <p className="mt-2 text-muted">{agent.description}</p>}
        <p className="mt-2 text-xs text-muted">
          A custom Sahu Agent shared with you{agent.tools.length ? ` · uses ${agent.tools.map((t) => AGENT_TOOL_ICONS[t as keyof typeof AGENT_TOOL_ICONS] ?? "").join(" ")}` : ""}
        </p>
      </div>
      <Link href={`/chat?agent=${agent.id}`} className="rounded-full bg-primary px-5 py-2.5 font-medium text-white">
        Start chatting
      </Link>
      <Link href="/agents" className="text-sm text-muted hover:text-ink">
        Make your own agent
      </Link>
    </main>
  );
}
