import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import type { ChatSource } from "@sahu/shared";
import { Markdown } from "@/components/chat/markdown";
import { SetupNeeded } from "@/components/setup-needed";
import { getCurrentUser, isAuthConfigured } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { getScheduleRun } from "@/lib/schedules/repo";
import { relativeTime } from "@/lib/time";

export const metadata: Metadata = { title: "Task result · Sahu AI" };
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function TaskRunPage({ params }: { params: Promise<{ id: string }> }) {
  if (!isAuthConfigured()) return <SetupNeeded />;
  const { id } = await params;
  const user = await getCurrentUser();
  if (!user) redirect(`/api/auth/refresh?next=${encodeURIComponent(`/tasks/runs/${id}`)}`);
  if (!UUID.test(id)) notFound();
  const run = await getScheduleRun(getDb(), user.id, id);
  if (!run) notFound();
  const result = run.result as { markdown?: string; sources?: ChatSource[] } | null;
  return (
    <div className="min-h-dvh pb-12">
      <header className="mx-auto flex max-w-3xl items-center gap-3 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-4">
        <Link href="/tasks" aria-label="Back to tasks" className="rounded-full p-2 text-muted hover:text-ink">
          <ArrowLeft className="size-5" aria-hidden />
        </Link>
        <div className="min-w-0">
          <h1 className="truncate text-xl font-semibold">⏰ {run.title}</h1>
          <p className="text-xs text-muted">{relativeTime(run.createdAt.toISOString())}</p>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4">
        {run.status === "done" && result?.markdown ? (
          <article className="rounded-2xl border border-white/10 bg-panel p-5">
            <Markdown text={result.markdown} sources={result.sources ?? []} />
          </article>
        ) : run.status === "failed" ? (
          <p className="rounded-2xl border border-fail/40 bg-fail/10 p-4 text-sm">{run.error ?? "This run failed."}</p>
        ) : (
          <p className="text-sm text-muted">This run is {run.status === "queued" ? "waiting in line" : run.status}… refresh in a minute.</p>
        )}
      </main>
    </div>
  );
}
