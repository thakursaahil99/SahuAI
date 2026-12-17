import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { SetupNeeded } from "@/components/setup-needed";
import { getCurrentUser, isAuthConfigured } from "@/lib/auth/session";
import { listCanvases } from "@/lib/canvas/repo";
import { getDb } from "@/lib/db/client";
import { relativeTime } from "@/lib/time";

export const metadata: Metadata = { title: "Canvas · Sahu AI" };
export const dynamic = "force-dynamic";

/** ✍️ All my canvases (Phase 16). New ones start from "Canvas" under an answer or a code block. */
export default async function CanvasListPage() {
  if (!isAuthConfigured()) return <SetupNeeded />;
  const user = await getCurrentUser();
  if (!user) redirect(`/api/auth/refresh?next=${encodeURIComponent("/canvas")}`);
  const rows = await listCanvases(getDb(), user.id);
  return (
    <div className="min-h-dvh pb-12">
      <header className="mx-auto flex max-w-3xl items-center gap-3 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-4">
        <Link href="/chat" aria-label="Back to chat" className="rounded-full p-2 text-muted hover:text-ink">
          <ArrowLeft className="size-5" aria-hidden />
        </Link>
        <div>
          <h1 className="text-xl font-semibold">✍️ Canvas</h1>
          <p className="text-xs text-muted">Documents and code you edit together with Sahu — every version is kept.</p>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4">
        {rows.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted">
            No canvases yet. Under any answer or code block, press <strong>Canvas</strong> to open it here.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {rows.map((c) => (
              <li key={c.id}>
                <Link href={`/canvas/${c.id}`} className="flex items-center gap-3 rounded-2xl border border-white/10 bg-panel px-3 py-2.5 hover:border-white/25">
                  <span aria-hidden>{c.kind === "doc" ? "📝" : c.kind === "html" ? "🌐" : "💻"}</span>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{c.title}</span>
                  <span className="text-xs text-muted">{relativeTime(c.updatedAt.toISOString())}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
