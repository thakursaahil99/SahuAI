import Link from "next/link";

/** Shown instead of login/chat when DATABASE_URL or AUTH_SECRET is missing (e.g. a fresh native setup). */
export function SetupNeeded() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-5 px-6 py-12">
      <p className="text-5xl" aria-hidden>
        🛠️
      </p>
      <h1 className="text-2xl font-semibold">Login isn't set up yet</h1>
      <p className="text-muted">
        Saved chats and login need Postgres. Set both of these in the repo root's <code className="inline-code">.env</code>,
        then restart the server:
      </p>
      <pre className="overflow-x-auto rounded-2xl border border-white/10 bg-panel p-4 text-sm">
        {`DATABASE_URL=postgres://sahu:<password>@localhost:5433/sahu
AUTH_SECRET=<output of openssl rand -hex 32>`}
      </pre>
      <p className="text-sm text-muted">
        With Docker, <code className="inline-code">pnpm stack:dev</code> starts Postgres. Full steps: README → &quot;Phase 2&quot;.
      </p>
      <Link href="/" className="text-sm text-primary-2 underline underline-offset-2">
        ← Home (system status)
      </Link>
    </main>
  );
}
