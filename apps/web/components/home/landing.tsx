import { FileText, Globe, Languages, Lock, Mic, Server, Bot } from "lucide-react";
import Link from "next/link";
import type { ComponentType } from "react";
import { CREATOR_NAME, PRODUCT_NAME, TAGLINE } from "@sahu/shared";
import { SahuOrb } from "@/components/orb/sahu-orb";
import { InstallButton } from "@/components/pwa/install-button";
import { SessionResume } from "./session-resume";

type Icon = ComponentType<{ className?: string; "aria-hidden"?: boolean }>;

/** Live vs. coming: the landing page must not promise features that aren't built yet. */
const FEATURES: { icon: Icon; title: string; body: string; soon?: boolean }[] = [
  { icon: Server, title: "Your own AI", body: "Open-source models on your own server. No OpenAI or Google APIs." },
  { icon: Languages, title: "English · Hindi · Hinglish", body: "Answers in whatever language you ask in." },
  { icon: Globe, title: "Web search", body: "Fresh information from the web, with sources [1] [2]." },
  { icon: Lock, title: "Private", body: "Your chats and documents never leave the server. No tracking." },
  { icon: FileText, title: "Chat with documents", body: "Upload a PDF or DOCX and ask questions — answers cite page numbers." },
  { icon: Mic, title: "Voice", body: "Talk and listen — English and Hindi voices.", soon: true },
  { icon: Bot, title: "Sahu Agents", body: "Custom assistants for your own work.", soon: true },
];

const STEPS = [
  { n: 1, title: "Create an account", body: "Just an email and password. No Google login, no tracking." },
  { n: 2, title: "Ask", body: "Type your question. Sahu searches the web when it needs to." },
  { n: 3, title: "Install", body: "Like an app on your phone or PC. No app store needed." },
];

/** Public landing page (build prompt §11.11). Server component; only small bits are client-side. */
export function Landing() {
  return (
    <div className="min-h-dvh">
      <SessionResume />
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 pt-[max(1.25rem,env(safe-area-inset-top))]">
        <span className="flex items-center gap-2 text-lg font-semibold">
          <span aria-hidden className="size-7 rounded-full bg-gradient-to-br from-primary to-primary-2" />
          {PRODUCT_NAME}
        </span>
        <nav aria-label="Account" className="flex items-center gap-2">
          <Link href="/login" className="rounded-full px-4 py-2 text-sm text-muted hover:text-ink">
            Login
          </Link>
          <Link href="/signup" className="rounded-full bg-white/10 px-4 py-2 text-sm font-medium hover:bg-white/15">
            Sign up
          </Link>
        </nav>
      </header>

      <main>
        <section className="mx-auto flex max-w-4xl flex-col items-center gap-6 px-5 pt-16 pb-20 text-center md:pt-24">
          <SahuOrb size={128} still />
          <h1 className="text-4xl leading-tight font-semibold tracking-tight md:text-6xl">
            <span className="bg-gradient-to-r from-primary to-primary-2 bg-clip-text text-transparent">{PRODUCT_NAME}</span>
            <br />
            your own AI
          </h1>
          <p className="max-w-xl text-lg text-muted">{TAGLINE}. 100% self-hosted, built on open-source models.</p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/signup"
              className="rounded-full bg-gradient-to-r from-primary to-primary-2 px-6 py-3 font-medium text-white shadow-lg shadow-primary/30 hover:opacity-95"
            >
              Get started — it's free →
            </Link>
          </div>
          {/* Own row with reserved height: the button only appears once the browser offers installing. */}
          <div className="flex min-h-11 justify-center">
            <InstallButton />
          </div>
        </section>

        <section aria-labelledby="features-title" className="mx-auto max-w-6xl px-5 pb-20">
          <h2 id="features-title" className="mb-8 text-center text-2xl font-semibold md:text-3xl">
            What it can do
          </h2>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURES.map(({ icon: Icon, title, body, soon }) => (
              <li key={title} className="rounded-3xl border border-white/10 bg-panel p-5">
                <div className="mb-3 flex items-center justify-between">
                  <Icon className="size-6 text-primary-2" aria-hidden />
                  {soon && <span className="rounded-full bg-accent/15 px-2 py-0.5 text-xs text-accent">Coming soon</span>}
                </div>
                <h3 className="font-medium">{title}</h3>
                <p className="mt-1 text-sm text-muted">{body}</p>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="how-title" className="mx-auto max-w-4xl px-5 pb-20">
          <h2 id="how-title" className="mb-8 text-center text-2xl font-semibold md:text-3xl">
            How it works
          </h2>
          <ol className="grid gap-4 md:grid-cols-3">
            {STEPS.map((s) => (
              <li key={s.n} className="rounded-3xl border border-white/10 bg-panel p-5">
                <span className="grid size-9 place-items-center rounded-full bg-primary/20 font-semibold">{s.n}</span>
                <h3 className="mt-3 font-medium">{s.title}</h3>
                <p className="mt-1 text-sm text-muted">{s.body}</p>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="about-title" className="mx-auto max-w-3xl px-5 pb-20 text-center">
          <h2 id="about-title" className="text-2xl font-semibold">
            Who built it
          </h2>
          <p className="mt-3 text-muted">
            {PRODUCT_NAME} was built by <strong className="text-ink">{CREATOR_NAME}</strong> on open-source language models
            (Qwen3). It is not ChatGPT, Claude or Gemini — it's an AI of its own, running on its own server.
          </p>
        </section>
      </main>

      <footer className="border-t border-white/5 px-5 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-center text-sm text-muted">
        <p>
          © {new Date().getFullYear()} {PRODUCT_NAME} ·{" "}
          <Link href="/status" className="hover:text-ink">
            System status
          </Link>
        </p>
        <p className="mt-1">Sahu AI can make mistakes. Check important information.</p>
      </footer>
    </div>
  );
}
