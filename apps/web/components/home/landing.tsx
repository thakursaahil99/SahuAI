import { ArrowRight, BookOpenText, Bot, FileText, Globe, GraduationCap, Languages, Lock, Mic, Server } from "lucide-react";
import Link from "next/link";
import type { ComponentType } from "react";
import { CREATOR_NAME, PRODUCT_NAME } from "@sahu/shared";
import { HeroScene } from "@/components/landing/hero-scene";
import { ShowcaseSlider } from "@/components/landing/showcase-slider";
import { TiltCard } from "@/components/landing/tilt-card";
import { UseCases } from "@/components/landing/use-cases";
import { WordRotator } from "@/components/landing/word-rotator";
import { InstallButton } from "@/components/pwa/install-button";
import { SessionResume } from "./session-resume";

type Icon = ComponentType<{ className?: string; "aria-hidden"?: boolean }>;

/** Live vs. coming: the landing page must not promise features that aren't built yet. */
const FEATURES: { icon: Icon; title: string; body: string; soon?: boolean }[] = [
  { icon: Server, title: "Your own AI", body: "Open-source models on Sahu's own server. No OpenAI or Google APIs." },
  { icon: Languages, title: "English · हिंदी · Hinglish", body: "Answers in whatever language and style you ask in." },
  { icon: Globe, title: "Web search", body: "Fresh information from the web, every fact with its source." },
  { icon: FileText, title: "Chat with documents", body: "PDF, Word, Excel: answers point to the exact page." },
  { icon: BookOpenText, title: "Deep Research", body: "Cited reports from many sources, made in the background." },
  { icon: Bot, title: "Sahu Agents", body: "Your own assistants with their own tools and files." },
  { icon: GraduationCap, title: "Learns from you", body: "Correct an answer once, and Sahu remembers it next time." },
  { icon: Lock, title: "Private by design", body: "Chats are stored only on Sahu's own server. No ads, no tracking." },
  { icon: Mic, title: "Voice", body: "Talk and listen, in English and Hindi.", soon: true },
];

const MARQUEE = ["English", "हिंदी", "Hinglish", "Web search", "PDF · Word · Excel", "Deep Research", "Agents", "Canvas", "Memory", "Python", "Offline mode", "Open source"];

const STEPS = [
  { n: 1, title: "Create an account", body: "Just an email and a password. No Google login, no tracking." },
  { n: 2, title: "Ask anything", body: "Type, attach a file or paste a photo. Sahu searches the web when it needs to." },
  { n: 3, title: "Install it", body: "Add it to your phone or PC like an app. No app store needed." },
];

const FAQ = [
  ["Is it free?", "Yes. Create an account and start asking. There is a fair daily limit so everyone gets a turn."],
  ["Is it ChatGPT?", `No. ${PRODUCT_NAME} is its own assistant, built by ${CREATOR_NAME} on open-source models (Qwen) that run on Sahu's own server.`],
  ["Who can see my chats?", "Only you. Chats are stored on Sahu's own server and aren't sold or used for ads. You can download or delete everything in Settings."],
  ["Does it work in Hindi?", "Yes: English, Hindi (Devanagari) and Hinglish. It answers in the language you ask in."],
  ["Can it make mistakes?", "Yes, like every AI. For important things, check the sources it shows, or ask it to search the web."],
] as const;

/** Public landing page (build prompt §11.11). Server-rendered; the moving parts are small client islands. */
export function Landing() {
  return (
    <div className="landing min-h-dvh overflow-x-clip">
      <SessionResume />
      <header className="landing-nav">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-3">
          <Link href="/" className="flex items-center gap-2 text-lg font-semibold">
            <span aria-hidden className="size-7 rounded-full bg-gradient-to-br from-primary to-primary-2 shadow-[0_0_20px_rgb(124_108_255/0.6)]" />
            {PRODUCT_NAME}
          </Link>
          <nav aria-label="Page" className="hidden items-center gap-7 text-sm text-muted md:flex">
            <a href="#tour" className="hover:text-ink">
              Product
            </a>
            <a href="#features" className="hover:text-ink">
              Features
            </a>
            <a href="#faq" className="hover:text-ink">
              FAQ
            </a>
          </nav>
          <nav aria-label="Account" className="flex items-center gap-2">
            <Link href="/login" className="rounded-full px-4 py-2 text-sm text-muted hover:text-ink">
              Login
            </Link>
            <Link href="/signup" className="rounded-full bg-ink px-4 py-2 text-sm font-medium text-bg hover:opacity-90">
              Sign up
            </Link>
          </nav>
        </div>
      </header>

      <main>
        {/* ── Hero ── */}
        <section className="relative mx-auto grid max-w-6xl items-center gap-10 px-5 pt-10 pb-16 md:pt-16 lg:grid-cols-[1.05fr_1fr] lg:pb-24">
          <div className="fade-up text-center lg:text-left">
            <p className="glass mx-auto inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs text-muted lg:mx-0">
              <span className="size-1.5 rounded-full bg-ok shadow-[0_0_8px_var(--color-ok)]" /> Built in India · runs on open-source models
            </p>
            <h1 className="mt-5 text-5xl leading-[1.05] font-semibold tracking-tight md:text-7xl">
              Your own AI,
              <br />
              <span className="sr-only">for study, work and every question</span>
              <span aria-hidden>
                <WordRotator words={["for study.", "for work.", "in Hinglish.", "for everyone."]} />
              </span>
            </h1>
            <p className="mx-auto mt-5 max-w-xl text-lg text-muted lg:mx-0">Ask in English, हिंदी or Hinglish. Get answers with sources, help with your documents, and an assistant that learns from you.</p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3 lg:justify-start">
              <Link href="/signup" className="btn-primary group">
                Get started, it&apos;s free <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
              </Link>
              <a href="#tour" className="glass rounded-full px-6 py-3 font-medium hover:bg-white/10">
                See how it works
              </a>
            </div>
            <div className="mt-3 flex min-h-11 justify-center lg:justify-start">
              <InstallButton />
            </div>
          </div>
          <HeroScene />
        </section>

        {/* ── What it does, moving strip ── */}
        <div className="marquee" aria-hidden>
          <div className="marquee-track">
            {[...MARQUEE, ...MARQUEE].map((m, n) => (
              <span key={n} className="flex items-center gap-10">
                {m}
                <span className="text-primary">✦</span>
              </span>
            ))}
          </div>
        </div>

        {/* ── Product tour slider ── */}
        <section id="tour" aria-labelledby="tour-title" className="mx-auto max-w-6xl scroll-mt-20 px-5 py-24">
          <div className="mx-auto mb-10 max-w-2xl text-center">
            <h2 id="tour-title" className="text-3xl font-semibold tracking-tight md:text-5xl">
              One assistant. <span className="text-gradient">Many superpowers.</span>
            </h2>
            <p className="mt-3 text-lg text-muted">A quick look at what Sahu does every day.</p>
          </div>
          <ShowcaseSlider />
        </section>

        {/* ── Features ── */}
        <section id="features" aria-labelledby="features-title" className="mx-auto max-w-6xl scroll-mt-20 px-5 pb-24">
          <div className="mx-auto mb-12 max-w-2xl text-center">
            <h2 id="features-title" className="text-3xl font-semibold tracking-tight md:text-5xl">
              Everything in one place
            </h2>
            <p className="mt-3 text-lg text-muted">Thoughtful features, without the clutter.</p>
          </div>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map(({ icon: Icon, title, body, soon }) => (
              <li key={title}>
                <TiltCard className="h-full">
                  <div className="mb-5 flex items-center justify-between">
                    <span className="icon-tile">
                      <Icon className="size-5" aria-hidden />
                    </span>
                    {soon && <span className="rounded-full bg-accent/15 px-2 py-0.5 text-xs text-accent">Coming soon</span>}
                  </div>
                  <h3 className="text-lg font-semibold">{title}</h3>
                  <p className="mt-1.5 text-muted">{body}</p>
                </TiltCard>
              </li>
            ))}
          </ul>
        </section>

        {/* ── Numbers band ── */}
        <section aria-label="Sahu in numbers" className="mx-auto max-w-6xl px-5 pb-24">
          <dl className="stat-band grid grid-cols-2 gap-y-8 md:grid-cols-4">
            {[
              ["3", "languages"],
              ["100%", "self-hosted"],
              ["0", "ads or trackers"],
              ["₹0", "to start"],
            ].map(([v, l]) => (
              <div key={l} className="text-center">
                <dt className="sr-only">{l}</dt>
                <dd className="text-gradient text-4xl font-semibold tracking-tight md:text-5xl">{v}</dd>
                <dd className="mt-1 text-sm text-muted">{l}</dd>
              </div>
            ))}
          </dl>
        </section>

        {/* ── Use cases slider ── */}
        <section aria-labelledby="cases-title" className="mx-auto max-w-6xl px-5 pb-24">
          <UseCases />
        </section>

        {/* ── How it works ── */}
        <section aria-labelledby="how-title" className="mx-auto max-w-5xl px-5 pb-24">
          <h2 id="how-title" className="mb-12 text-center text-3xl font-semibold tracking-tight md:text-5xl">
            Start in a minute
          </h2>
          <ol className="steps grid gap-6 md:grid-cols-3">
            {STEPS.map((s) => (
              <li key={s.n} className="relative text-center">
                <span className="step-dot">{s.n}</span>
                <h3 className="mt-5 text-lg font-semibold">{s.title}</h3>
                <p className="mt-1.5 text-muted">{s.body}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* ── FAQ ── */}
        <section id="faq" aria-labelledby="faq-title" className="mx-auto max-w-3xl scroll-mt-20 px-5 pb-24">
          <h2 id="faq-title" className="mb-8 text-center text-3xl font-semibold tracking-tight md:text-5xl">
            Questions
          </h2>
          <div className="divide-y divide-white/10 rounded-3xl border border-white/10 bg-panel">
            {FAQ.map(([q, a]) => (
              <details key={q} className="faq group px-6">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-5 font-medium">
                  {q}
                  <span aria-hidden className="text-xl text-muted transition-transform group-open:rotate-45">
                    +
                  </span>
                </summary>
                <p className="pb-5 text-muted">{a}</p>
              </details>
            ))}
          </div>
        </section>

        {/* ── Closing CTA ── */}
        <section className="mx-auto max-w-6xl px-5 pb-24">
          <div className="cta-band">
            <h2 className="text-3xl font-semibold tracking-tight md:text-5xl">Say namaste to {PRODUCT_NAME}.</h2>
            <p className="mx-auto mt-3 max-w-xl text-lg text-muted">Free to start. Your chats stay yours.</p>
            <Link href="/signup" className="btn-primary group mt-8">
              Create your free account <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-white/5 px-5 py-10 pb-[max(2.5rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 text-sm text-muted md:flex-row">
          <p className="flex items-center gap-2">
            <span aria-hidden className="size-5 rounded-full bg-gradient-to-br from-primary to-primary-2" />© {new Date().getFullYear()} {PRODUCT_NAME} · Built by {CREATOR_NAME}
          </p>
          <nav aria-label="Footer" className="flex gap-6">
            <Link href="/login" className="hover:text-ink">
              Login
            </Link>
            <Link href="/offline" className="hover:text-ink">
              Offline mode
            </Link>
            <Link href="/status" className="hover:text-ink">
              System status
            </Link>
          </nav>
        </div>
        <p className="mt-4 text-center text-xs text-muted">{PRODUCT_NAME} can make mistakes. Check important information.</p>
      </footer>
    </div>
  );
}
