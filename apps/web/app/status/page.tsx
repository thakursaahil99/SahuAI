import type { Metadata } from "next";
import Link from "next/link";
import { HealthStatus } from "../health-status";

export const metadata: Metadata = { title: "System status · Sahu AI" };

/** Live dependency status (was the Phase 0 home page). */
export default function StatusPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-6 px-5 py-12">
      <Link href="/" className="text-sm text-muted hover:text-ink">
        ← Home
      </Link>
      <HealthStatus />
    </main>
  );
}
