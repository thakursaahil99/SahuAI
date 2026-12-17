"use client";

import { ArrowUp, BookOpenText, Brain, Command, FileText, Globe, ImageIcon, MessageSquare, Mic } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ComponentType } from "react";
import { MAX_MESSAGE_CHARS, PRODUCT_NAME, type ConversationListItem, type PublicUser } from "@sahu/shared";
import { openCommandPalette } from "@/components/command/command-palette";
import { BottomNav } from "@/components/nav/bottom-nav";
import { NotificationBell } from "@/components/notify/notification-bell";
import { SahuOrb } from "@/components/orb/sahu-orb";
import { InstallButton } from "@/components/pwa/install-button";
import { useI18n } from "@/components/i18n/i18n-provider";
import { firstName, greetingKey, setPendingPrompt } from "@/lib/greeting";
import { relativeTime } from "@/lib/time";
import { SessionHint } from "./session-resume";

const SUGGESTIONS = [
  "How can I make today more productive?",
  "Explain list comprehensions in Python",
  "Write a short leave application for me",
  "Explain compound interest with an example",
  "Plan a healthy breakfast for me",
];

/** Same key the chat page reads, so "🔎 Web se poochho" opens chat with search on. */
const SEARCH_KEY = "sahu.searchMode";

/** Logged-in home (build prompt §11.3): greeting, big composer, recent chats, quick actions. */
export function HomeDashboard({
  user,
  recent,
  features,
}: {
  user: PublicUser;
  recent: ConversationListItem[];
  features: { search: boolean; vision?: boolean };
}) {
  const router = useRouter();
  const { t } = useI18n();
  // Greeting depends on the *user's* clock, so compute it after mount.
  const [hour, setHour] = useState(12);
  useEffect(() => setHour(new Date().getHours()), []);

  const startChat = (text: string, deepThink = false) => {
    setPendingPrompt(text, { deepThink });
    router.push("/chat");
  };

  return (
    <div className="min-h-dvh pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:pb-10">
      <SessionHint />
      <header className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-2">
        <span className="flex items-center gap-2 font-semibold">
          <span aria-hidden className="size-6 rounded-full bg-gradient-to-br from-primary to-primary-2" />
          {PRODUCT_NAME}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={openCommandPalette}
            className="hidden items-center gap-2 rounded-full px-3 py-1.5 text-sm text-muted ring-1 ring-white/10 hover:text-ink sm:inline-flex"
          >
            <Command className="size-4" aria-hidden /> {t("home.search")}
            <kbd className="rounded bg-white/10 px-1.5 font-mono text-[11px]">Ctrl K</kbd>
          </button>
          <NotificationBell />
          <Link
            href="/settings"
            aria-label={t("home.profile")}
            className="grid size-9 place-items-center rounded-full bg-primary/20 font-semibold ring-1 ring-primary/30"
          >
            {firstName(user.name).charAt(0).toUpperCase()}
          </Link>
        </div>
      </header>

      <main className="mx-auto flex max-w-3xl flex-col gap-8 px-4">
        <section className="flex flex-col items-center gap-4 pt-6 text-center md:pt-12">
          <SahuOrb size={96} />
          <h1 className="text-3xl font-semibold tracking-tight md:text-4xl" suppressHydrationWarning>
            {t(greetingKey(hour))}, {firstName(user.name)} 👋
          </h1>
          <p className="text-muted">{t("home.subtitle")}</p>
        </section>

        <HomeComposer onSubmit={startChat} />

        <section aria-labelledby="quick-title">
          <h2 id="quick-title" className="sr-only">
            Quick actions
          </h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <QuickAction icon={Mic} label={t("home.qa.voice")} soon={t("home.qa.voiceSoon")} />
            <QuickAction
              icon={ImageIcon}
              label={t("home.qa.photo")}
              soon={features.vision ? undefined : t("home.qa.photoSoon")}
              onClick={() => router.push("/chat")}
            />
            <QuickAction
              icon={Globe}
              label={t("home.qa.web")}
              soon={features.search ? undefined : t("home.qa.webOff")}
              onClick={() => {
                localStorage.setItem(SEARCH_KEY, "on");
                router.push("/chat");
              }}
            />
            <QuickAction icon={FileText} label={t("home.qa.pdf")} onClick={() => router.push("/documents")} />
            <QuickAction
              icon={BookOpenText}
              label={t("home.qa.research")}
              soon={features.search ? undefined : t("home.qa.webOff")}
              onClick={() => router.push("/research")}
            />
          </div>
        </section>

        <section aria-labelledby="recent-title" className="rounded-3xl border border-white/10 bg-panel p-4 backdrop-blur">
          <div className="mb-2 flex items-center justify-between px-1">
            <h2 id="recent-title" className="font-medium">
              {t("home.recent")}
            </h2>
            <Link href="/chat" className="text-sm text-muted hover:text-ink">
              {t("home.newChat")}
            </Link>
          </div>
          {recent.length === 0 ? (
            <p className="px-1 py-4 text-sm text-muted">{t("home.noChats")}</p>
          ) : (
            <ul className="divide-y divide-white/5">
              {recent.map((c) => (
                <li key={c.id}>
                  <Link href={`/chat/${c.id}`} className="flex items-center gap-3 rounded-xl px-1 py-2.5 hover:bg-white/5">
                    <MessageSquare className="size-4 shrink-0 text-muted" aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{c.title}</span>
                    <span className="shrink-0 text-xs text-muted" suppressHydrationWarning>
                      {relativeTime(c.updatedAt, undefined, t)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="flex justify-center">
          <InstallButton />
        </div>
      </main>

      <BottomNav />
    </div>
  );
}

function HomeComposer({ onSubmit }: { onSubmit: (text: string, deepThink: boolean) => void }) {
  const { t } = useI18n();
  const [text, setText] = useState("");
  const [deepThink, setDeepThink] = useState(false);
  const [hint, setHint] = useState(0);

  // Rotate the placeholder through suggestions while the box is empty.
  useEffect(() => {
    if (text) return;
    const id = setInterval(() => setHint((i) => (i + 1) % SUGGESTIONS.length), 4000);
    return () => clearInterval(id);
  }, [text]);

  const valid = text.trim().length > 0 && text.length <= MAX_MESSAGE_CHARS;
  const submit = () => valid && onSubmit(text.trim(), deepThink);

  return (
    <section aria-label={t("home.ask")} className="flex flex-col gap-3">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="rounded-3xl border border-white/10 bg-panel p-2 shadow-2xl shadow-black/30 backdrop-blur-xl focus-within:border-primary/50"
      >
        <label htmlFor="home-composer" className="sr-only">
          {t("home.ask")}
        </label>
        <textarea
          id="home-composer"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          rows={2}
          placeholder={SUGGESTIONS[hint]}
          className="block w-full resize-none bg-transparent px-3 py-2 text-base outline-none placeholder:text-muted/70"
        />
        <div className="flex items-center justify-between px-1 pt-1">
          <button
            type="button"
            aria-pressed={deepThink}
            onClick={() => setDeepThink((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm ring-1 ${
              deepThink ? "bg-accent/15 text-accent ring-accent/50" : "text-muted ring-white/10 hover:text-ink"
            }`}
          >
            <Brain className="size-4" aria-hidden /> {t("home.deepThink")}
          </button>
          <button
            type="submit"
            disabled={!valid}
            aria-label={t("home.send")}
            className="grid size-10 place-items-center rounded-full bg-gradient-to-br from-primary to-primary-2 text-white disabled:opacity-30"
          >
            <ArrowUp className="size-5" aria-hidden />
          </button>
        </div>
      </form>
      <div className="flex flex-wrap justify-center gap-2">
        {SUGGESTIONS.slice(0, 3).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => onSubmit(s, false)}
            className="rounded-full border border-white/10 px-3 py-1.5 text-sm text-muted hover:border-primary/40 hover:text-ink"
          >
            {s}
          </button>
        ))}
      </div>
    </section>
  );
}

function QuickAction({
  icon: Icon,
  label,
  soon,
  onClick,
}: {
  icon: ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  label: string;
  /** Set when the feature isn't available yet: card is disabled and explains why. */
  soon?: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={Boolean(soon) || !onClick}
      title={soon}
      className="flex flex-col items-start gap-3 rounded-2xl border border-white/10 bg-panel p-4 text-left transition-colors enabled:hover:border-primary/40 disabled:opacity-60"
    >
      <Icon className="size-5 text-primary-2" aria-hidden />
      <span className="text-sm font-medium">{label}</span>
      {soon && <span className="text-xs text-muted">{soon}</span>}
    </button>
  );
}
