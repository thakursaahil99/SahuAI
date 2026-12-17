"use client";

import { AlertTriangle, ArrowLeft, CheckCircle2, Download, Loader2, Printer, Search, Trash2, XCircle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { ChatSource } from "@sahu/shared";
import { apiFetch, errorMessage } from "@/components/chat/api-fetch";
import { Markdown } from "@/components/chat/markdown";
import { NotificationBell } from "@/components/notify/notification-bell";
import { PushToggle } from "@/components/notify/push-toggle";
import type { ResearchJobDto } from "@/lib/research/repo";
import { relativeTime } from "@/lib/time";

const ACTIVE = new Set(["queued", "running"]);

const STEP_LABEL: Record<string, string> = {
  planning: "Planning sub-questions…",
  searching: "Searching the web…",
  writing: "Writing a section…",
  summarizing: "Writing the summary…",
  done: "Done",
};

function StatusBadge({ job }: { job: ResearchJobDto }) {
  if (job.status === "done") return <CheckCircle2 className="size-5 shrink-0 text-ok" aria-label="Done" />;
  if (job.status === "failed") return <AlertTriangle className="size-5 shrink-0 text-fail" aria-label="Failed" />;
  if (job.status === "cancelled") return <XCircle className="size-5 shrink-0 text-muted" aria-label="Cancelled" />;
  return <Loader2 className="size-5 shrink-0 animate-spin text-primary-2" aria-label={job.status === "queued" ? "Waiting" : "Running"} />;
}

function Header({ title, subtitle, back }: { title: string; subtitle?: string; back: string }) {
  return (
    <header className="mx-auto flex max-w-3xl items-center gap-3 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-4 print:hidden">
      <Link href={back} aria-label="Back" className="rounded-full p-2 text-muted hover:text-ink">
        <ArrowLeft className="size-5" aria-hidden />
      </Link>
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-xl font-semibold">{title}</h1>
        {subtitle && <p className="text-xs text-muted">{subtitle}</p>}
      </div>
      <NotificationBell />
    </header>
  );
}

/** /research — start a report and see past ones. */
export function ResearchList({ initialJobs, perDay, searchEnabled }: { initialJobs: ResearchJobDto[]; perDay: number; searchEnabled: boolean }) {
  const router = useRouter();
  const [jobs, setJobs] = useState(initialJobs);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const anyActive = jobs.some((j) => ACTIVE.has(j.status));

  useEffect(() => {
    if (!anyActive) return;
    const t = setInterval(async () => {
      const res = await apiFetch("/api/research").catch(() => null);
      if (res?.ok) setJobs(((await res.json()) as { jobs: ResearchJobDto[] }).jobs);
    }, 4000);
    return () => clearInterval(t);
  }, [anyActive]);

  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || question.trim().length < 8) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch("/api/research", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: question.trim() }),
      });
      if (!res.ok) throw new Error(await errorMessage(res));
      const { job } = (await res.json()) as { job: ResearchJobDto };
      router.push(`/research/${job.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't start the report");
      setBusy(false);
    }
  };

  return (
    <div className="min-h-dvh pb-12">
      <Header title="📚 Deep Research" subtitle={`Sahu searches many sources and writes a cited report · ${perDay} per day`} back="/chat" />
      <main className="mx-auto flex max-w-3xl flex-col gap-4 px-4">
        <form onSubmit={start} className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-panel p-4">
          <label htmlFor="rq" className="text-sm font-medium">
            What should Sahu research?
          </label>
          <textarea
            id="rq"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            rows={3}
            maxLength={1000}
            disabled={!searchEnabled}
            placeholder="e.g. Compare rooftop solar subsidies in Punjab, Haryana and Himachal for 2026"
            className="w-full resize-y rounded-xl bg-black/20 p-3 text-sm outline-none ring-1 ring-white/10 focus:ring-primary"
          />
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={busy || !searchEnabled || question.trim().length < 8}
              className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Search className="size-4" aria-hidden />}
              Start research
            </button>
            <PushToggle onError={setError} />
          </div>
          <p className="text-xs text-muted">
            Takes a few minutes. You can close the app — the report keeps going and you get a notification when it&apos;s ready.
          </p>
          {!searchEnabled && <p className="text-sm text-warn">Web search is turned off on this server, so research can&apos;t run.</p>}
          {error && (
            <p role="alert" className="text-sm text-fail">
              {error}
            </p>
          )}
        </form>

        {jobs.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted">No reports yet.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {jobs.map((j) => (
              <li key={j.id}>
                <Link href={`/research/${j.id}`} className="flex items-center gap-3 rounded-2xl border border-white/10 bg-panel px-3 py-2.5 hover:border-white/25">
                  <StatusBadge job={j} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{j.title}</p>
                    <p className="text-xs text-muted">
                      {ACTIVE.has(j.status) ? (STEP_LABEL[String(j.progress?.step)] ?? "Waiting in line…") : j.status === "done" ? "Ready" : j.status}
                      {" · "}
                      {relativeTime(j.createdAt)}
                    </p>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}

/** /research/[id] — live progress, then the report. */
export function ResearchDetail({ initialJob }: { initialJob: ResearchJobDto }) {
  const router = useRouter();
  const [job, setJob] = useState(initialJob);
  const [error, setError] = useState<string | null>(null);
  const active = ACTIVE.has(job.status);

  useEffect(() => {
    if (!active) return;
    const t = setInterval(async () => {
      const res = await apiFetch(`/api/research/${job.id}`).catch(() => null);
      if (res?.ok) setJob(((await res.json()) as { job: ResearchJobDto }).job);
    }, 3000);
    return () => clearInterval(t);
  }, [active, job.id]);

  const remove = async () => {
    if (!confirm(active ? "Stop this report and delete it?" : "Delete this report?")) return;
    const res = await apiFetch(`/api/research/${job.id}`, { method: "DELETE" });
    if (!res.ok) return setError(await errorMessage(res));
    router.push("/research");
    router.refresh();
  };

  const progress = job.progress as { step?: string; questions?: string[]; current?: number; sources?: number; log?: string[] } | null;
  const result = job.result as { markdown?: string; sources?: ChatSource[] } | null;

  return (
    <div className="min-h-dvh pb-12">
      <Header title={job.title} subtitle={`Started ${relativeTime(job.createdAt)}`} back="/research" />
      <main className="mx-auto flex max-w-3xl flex-col gap-4 px-4">
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          {job.status === "done" && (
            <>
              <a
                href={`/api/research/${job.id}/export`}
                className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm ring-1 ring-white/15 hover:text-ink"
              >
                <Download className="size-4" aria-hidden /> Download .md
              </a>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm ring-1 ring-white/15 hover:text-ink"
                title="Your browser's print dialog has “Save as PDF” — it keeps Hindi text shaped correctly"
              >
                <Printer className="size-4" aria-hidden /> Print / Save as PDF
              </button>
            </>
          )}
          {active && <PushToggle onError={setError} />}
          <button
            type="button"
            onClick={() => void remove()}
            className="ml-auto inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm text-muted ring-1 ring-white/15 hover:text-fail"
          >
            <Trash2 className="size-4" aria-hidden /> {active ? "Stop & delete" : "Delete"}
          </button>
        </div>
        {error && (
          <p role="alert" className="text-sm text-fail">
            {error}
          </p>
        )}

        {active && (
          <section className="rounded-2xl border border-white/10 bg-panel p-4" aria-live="polite">
            <p className="flex items-center gap-2 text-sm font-medium">
              <Loader2 className="size-4 animate-spin text-primary-2" aria-hidden />
              {job.status === "queued" ? "Waiting in line…" : (STEP_LABEL[progress?.step ?? ""] ?? "Working…")}
            </p>
            {progress?.questions && progress.questions.length > 0 && (
              <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm">
                {progress.questions.map((q, i) => (
                  <li key={i} className={progress.current === i ? "text-ink" : (progress.current ?? -1) > i ? "text-muted line-through decoration-white/20" : "text-muted"}>
                    {q}
                  </li>
                ))}
              </ol>
            )}
            {typeof progress?.sources === "number" && progress.sources > 0 && <p className="mt-2 text-xs text-muted">{progress.sources} sources read so far</p>}
            {progress?.log && progress.log.length > 0 && (
              <ul className="mt-3 space-y-0.5 text-xs text-muted">
                {progress.log.slice(-6).map((l, i) => (
                  <li key={i}>{l}</li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-xs text-muted">You can leave this page — the report keeps going in the background.</p>
          </section>
        )}

        {job.status === "failed" && (
          <p className="rounded-2xl border border-fail/40 bg-fail/10 p-4 text-sm">{job.error ?? "The report failed."}</p>
        )}
        {job.status === "cancelled" && <p className="rounded-2xl border border-white/10 bg-panel p-4 text-sm text-muted">This report was stopped.</p>}

        {job.status === "done" && result?.markdown && (
          <article className="rounded-2xl border border-white/10 bg-panel p-5 print:border-0 print:bg-white print:p-0 print:text-black">
            <Markdown text={result.markdown} sources={result.sources ?? []} />
          </article>
        )}
      </main>
    </div>
  );
}
