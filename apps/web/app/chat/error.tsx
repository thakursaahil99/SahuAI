"use client";

export default function ChatError({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="flex h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="text-5xl" aria-hidden>
        😴
      </p>
      <h1 className="text-xl font-semibold">The server is napping</h1>
      <p className="max-w-sm text-muted">Can't reach the database or server. Please try again in 30 seconds.</p>
      <button
        type="button"
        onClick={reset}
        className="rounded-full bg-gradient-to-r from-primary to-primary-2 px-5 py-2.5 font-medium text-white"
      >
        Try again
      </button>
    </main>
  );
}
