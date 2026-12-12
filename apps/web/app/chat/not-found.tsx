import Link from "next/link";

export default function ChatNotFound() {
  return (
    <main className="flex h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="text-5xl" aria-hidden>
        🔍
      </p>
      <h1 className="text-xl font-semibold">Chat not found</h1>
      <p className="max-w-sm text-muted">It may have been deleted, or the link is wrong.</p>
      <Link href="/chat" className="rounded-full bg-gradient-to-r from-primary to-primary-2 px-5 py-2.5 font-medium text-white">
        Start a new chat
      </Link>
    </main>
  );
}
