"use client";

import { Menu, Plus } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { AgentInfo, SearchMode, StoredMessage } from "@sahu/shared";
import { SahuOrb } from "@/components/orb/sahu-orb";
import { planSend, type MentionSources } from "@/lib/composer/commands";
import { firstName, greetingFor, setPendingPrompt, takePendingPrompt } from "@/lib/greeting";
import { apiFetch, errorMessage } from "./api-fetch";
import { AttachButton, AttachmentChips, KnowledgeBasePicker, useAttachments } from "./attachments";
import { isPhoto, PhotoButton, PhotoChips, usePhotos } from "./photos";
import { MicButton } from "./voice";
import { useI18n } from "@/components/i18n/i18n-provider";
import { useShell } from "./chat-shell";
import { Composer } from "./composer";
import { Message } from "./message";
import { useChat, type RunOptions } from "./use-chat";

const SUGGESTIONS = [
  "Who are you and what can you do?",
  "Write a short Python function that checks for prime numbers",
  "Give me 5 simple time-management tips",
  "Explain the Pythagorean theorem with a formula",
];

interface Props {
  /** null = new chat (created on the first message). */
  conversationId: string | null;
  initialMessages: StoredMessage[];
  title?: string;
  /** 🤖 Custom Sahu Agent this chat talks to (Phase 16). */
  agent?: AgentInfo | null;
}

export function ChatApp({ conversationId, initialMessages, title, agent: sahuAgent = null }: Props) {
  const shell = useShell();
  const [deepThink, setDeepThink] = useState(false);
  const [agent, setAgent] = useState(false);
  const [search, setSearch] = useSearchMode(shell.features.search);
  const docs = useAttachments(conversationId);
  /** 📷 photos for the next message (Phase 14), only when a vision model is installed. */
  const photos = usePhotos();
  const { lang } = useI18n();
  /** Text from 🎤 dictation, handed to the composer. */
  const [dictated, setDictated] = useState<{ text: string; id: number } | null>(null);
  const opts: RunOptions = {
    deepThink,
    agent: agent && Boolean(shell.features.agent),
    search,
    documentIds: docs.documentIds,
    knowledgeBaseIds: docs.knowledgeBaseIds,
    agentId: sahuAgent?.id ?? null,
  };
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  const chat = useChat({
    conversationId,
    initialMessages,
    onConversationStarted: (id, firstMessage) => {
      // Give the new chat its own URL without remounting this view mid-stream.
      window.history.replaceState(null, "", `/chat/${id}`);
      shell.upsert({ id, title: firstMessage.replace(/\s+/g, " ").slice(0, 48) });
    },
    onTitle: (id, t) => shell.rename(id, t),
    onActivity: (id) => shell.upsert({ id }),
  });

  // "/" commands and "@" mentions (lib/composer/commands.ts).
  const commandFeatures = { agent: Boolean(shell.features.agent), search: shell.features.search, imageGen: Boolean(shell.features.imageGen) };
  /** What "/agent", "@web" or "@file" added to the last message: Regenerate and Edit keep it. */
  const lastExtras = useRef<RunOptions | null>(null);
  const sendText = async (text: string, sources: MentionSources, base: RunOptions): Promise<string | null> => {
    const plan = planSend(text, sources, { ...commandFeatures, hasAttachments: docs.documentIds.length > 0, hasMessages: chat.messages.length > 0 });
    if (plan.type === "error") return plan.message;
    if (plan.type === "research") {
      const res = await apiFetch("/api/research", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: plan.question }) });
      if (!res.ok) return errorMessage(res);
      window.location.assign(`/research/${((await res.json()) as { job: { id: string } }).job.id}`);
      return null;
    }
    if (plan.type === "open") {
      if (plan.prompt) setPendingPrompt(plan.prompt, { deepThink: base.deepThink });
      window.location.assign(plan.href); // a full load, so a new chat page picks the prompt up
      return null;
    }
    const run: RunOptions = {
      ...base,
      ...(plan.agent && { agent: true }),
      ...(plan.web !== undefined && shell.features.search && { search: plan.web ? ("on" as const) : ("off" as const) }),
      ...(plan.documentIds.length > 0 && { mentionedDocumentIds: plan.documentIds }),
    };
    lastExtras.current = { agent: plan.agent, search: run.search === "on" && plan.web ? "on" : "auto", mentionedDocumentIds: run.mentionedDocumentIds } as RunOptions;
    stickToBottom.current = true;
    chat.send(plan.text, run);
    return null;
  };
  /** Options for Regenerate / Edit: today's toggles plus what the message itself asked for. */
  const rerunOpts = (): RunOptions => {
    const x = lastExtras.current;
    return x ? { ...opts, agent: opts.agent || x.agent, search: x.search === "on" ? "on" : opts.search, mentionedDocumentIds: x.mentionedDocumentIds } : opts;
  };

  // A new chat gets its URL via replaceState, so the /chat page instance stays mounted.
  // When the user then opens "Nayi chat" (/chat again), React reuses it: start fresh.
  // Only react to the path *changing* to /chat, never to a render that happens
  // between our replaceState and Next updating usePathname mid-stream.
  const pathname = usePathname();
  const prevPath = useRef(pathname);
  const { reset } = chat;
  const { reset: resetDocs } = docs;
  useEffect(() => {
    const cameBack = prevPath.current !== "/chat" && pathname === "/chat";
    prevPath.current = pathname;
    if (cameBack && conversationId === null) {
      reset();
      resetDocs();
      lastExtras.current = null;
    }
  }, [pathname, conversationId, reset, resetDocs]);

  // A question typed on the Home screen: send it once this new chat opens.
  const tookPending = useRef(false);
  useEffect(() => {
    if (tookPending.current || conversationId !== null) return;
    tookPending.current = true; // Strict Mode runs effects twice in dev
    const pending = takePendingPrompt();
    if (!pending) return;
    if (pending.deepThink) setDeepThink(true);
    void sendText(pending.text, { documents: [], agents: [] }, { ...opts, deepThink: pending.deepThink || opts.deepThink }).then((problem) => {
      if (problem) setDictated({ text: pending.text, id: 0 }); // couldn't run it: put it in the box
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on mount
  }, []);

  const currentTitle = chat.conversationId
    ? (shell.conversations.find((c) => c.id === chat.conversationId)?.title ?? title)
    : undefined;

  useEffect(() => {
    document.title = currentTitle ? `${currentTitle} · Sahu AI` : "Chat · Sahu AI";
  }, [currentTitle]);

  // Follow the answer as it streams, unless the user scrolled up to read.
  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [chat.messages]);

  // Start at the bottom when opening an old chat.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  const lastUserIdx = chat.messages.findLastIndex((m) => m.role === "user");
  const lastIdx = chat.messages.length - 1;
  const last = chat.messages[lastIdx];

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex items-center gap-2 border-b border-white/5 px-3 py-2.5 pt-[max(0.625rem,env(safe-area-inset-top))]">
        <button
          type="button"
          onClick={shell.openSidebar}
          aria-label="Open chats"
          className="rounded-lg p-2 text-muted hover:text-ink md:hidden"
        >
          <Menu className="size-5" aria-hidden />
        </button>
        <h1 className="min-w-0 flex-1 truncate px-1 text-sm font-medium text-muted">{currentTitle ?? "New chat"}</h1>
        {sahuAgent && (
          <Link href="/agents" title={sahuAgent.description || sahuAgent.name} className="max-w-[40%] truncate rounded-full bg-primary/15 px-2 py-0.5 text-xs text-ink ring-1 ring-primary/30">
            {sahuAgent.emoji} {sahuAgent.name}
          </Link>
        )}
        <span className="rounded-full px-2 py-0.5 text-xs text-muted ring-1 ring-white/10">{deepThink ? "🧠 Deep" : "⚡ Fast"}</span>
        <Link href="/chat" aria-label="New chat" className="rounded-lg p-2 text-muted hover:text-ink md:hidden">
          <Plus className="size-5" aria-hidden />
        </Link>
      </header>

      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="flex-1 overflow-y-auto"
      >
        <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-6">
          {chat.messages.length === 0 ? (
            sahuAgent ? (
              <AgentEmptyState agent={sahuAgent} onPick={(s) => chat.send(s, opts)} />
            ) : (
              <EmptyState name={shell.user.name} onPick={(s) => chat.send(s, opts)} />
            )
          ) : (
            chat.messages.map((m, i) => (
              <Message
                key={m.id}
                message={m}
                canEdit={i === lastUserIdx}
                canRegenerate={i === lastIdx && m.role === "assistant"}
                busy={chat.isStreaming}
                onEdit={(text) => chat.editLast(text, rerunOpts())}
                onRegenerate={() => chat.regenerate(rerunOpts())}
                onFeedback={(v) => void chat.setFeedback(m.id, v)}
                canSpeak={shell.features.voice?.tts}
              />
            ))
          )}
        </div>
      </div>

      {/* Screen readers: announce start/end of an answer, not every token. */}
      <p className="sr-only" aria-live="polite">
        {chat.isStreaming ? "Sahu is writing an answer" : last?.role === "assistant" ? "Answer ready" : ""}
      </p>

      <div className="mx-auto w-full max-w-3xl px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <Composer
          busy={chat.isStreaming}
          deepThink={deepThink}
          onDeepThinkChange={setDeepThink}
          agent={shell.features.agent ? agent : null}
          onAgentChange={setAgent}
          search={shell.features.search ? search : null}
          onSearchChange={setSearch}
          commands={commandFeatures}
          onSend={async (text, sources) => {
            const problem = await sendText(text, sources, photos.urls.length ? { ...opts, images: photos.urls } : opts);
            if (!problem) photos.clear();
            return problem;
          }}
          onStop={chat.stop}
          attachments={
            <>
              <PhotoChips items={photos.items} onRemove={photos.remove} />
              <AttachmentChips items={docs.items} onRemove={docs.remove} />
            </>
          }
          tools={
            <>
              {shell.features.voice?.stt && (
                <MicButton
                  // Hindi UI → expect Hindi speech; otherwise let whisper detect it.
                  language={lang === "hi" ? "hi" : "auto"}
                  onText={(text) => setDictated((d) => ({ text, id: (d?.id ?? 0) + 1 }))}
                />
              )}
              {shell.features.vision && <PhotoButton onFiles={photos.add} />}
              <AttachButton onFiles={(files) => docs.add(files, chat.conversationId)} />
              <KnowledgeBasePicker selected={docs.knowledgeBaseIds} onChange={docs.setKnowledgeBaseIds} />
            </>
          }
          blockedReason={docs.blockedReason ?? (photos.pending ? "Preparing the photo…" : null)}
          onFiles={(files) => {
            // Dropped/pasted photos go to the vision model; everything else is a document.
            const pics = shell.features.vision ? files.filter(isPhoto) : [];
            if (pics.length) photos.add(pics);
            const rest = files.filter((file) => !pics.includes(file));
            if (rest.length) docs.add(rest, chat.conversationId);
          }}
          appendText={dictated}
        />
        <p className="mt-2 text-center text-xs text-muted">Sahu AI can make mistakes. Check important information.</p>
      </div>
    </div>
  );
}

const SEARCH_KEY = "sahu.searchMode";

/** 🌐 Search mode, remembered in this browser. "off" when the server has no web search. */
function useSearchMode(available: boolean): [SearchMode, (m: SearchMode) => void] {
  const [mode, setMode] = useState<SearchMode>("auto");
  useEffect(() => {
    const saved = localStorage.getItem(SEARCH_KEY);
    if (saved === "auto" || saved === "on" || saved === "off") setMode(saved);
  }, []);
  const set = (m: SearchMode) => {
    setMode(m);
    localStorage.setItem(SEARCH_KEY, m);
  };
  return [available ? mode : "off", set];
}

function EmptyState({ name, onPick }: { name: string; onPick: (s: string) => void }) {
  return (
    <div className="flex flex-col items-center gap-6 pt-[10vh] text-center">
      <SahuOrb size={72} decorative />
      <div>
        <h2 className="text-2xl font-semibold" suppressHydrationWarning>
          {greetingFor(new Date().getHours())}, {firstName(name)} 👋
        </h2>
        <p className="mt-1 text-muted">I'm Sahu AI. Ask in English, Hindi or Hinglish.</p>
      </div>
      <div className="grid w-full gap-2 sm:grid-cols-2">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => onPick(s)}
            className="rounded-2xl border border-white/10 bg-panel px-4 py-3 text-left text-sm text-muted transition-colors hover:border-primary/40 hover:text-ink"
          >
            {s}
          </button>
        ))}
      </div>
    </div>
  );
}

function AgentEmptyState({ agent, onPick }: { agent: AgentInfo; onPick: (s: string) => void }) {
  return (
    <div className="flex flex-col items-center gap-4 pt-[10vh] text-center">
      <span aria-hidden className="grid size-16 place-items-center rounded-3xl bg-primary/15 text-4xl ring-1 ring-primary/30">
        {agent.emoji}
      </span>
      <div>
        <h2 className="text-2xl font-semibold">{agent.name}</h2>
        {agent.description && <p className="mt-1 max-w-md text-muted">{agent.description}</p>}
        <p className="mt-1 text-xs text-muted">A custom Sahu Agent{agent.mine ? " you made" : ""}.</p>
      </div>
      {agent.starters.length > 0 && (
        <div className="grid w-full gap-2 sm:grid-cols-2">
          {agent.starters.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => onPick(s)}
              className="rounded-2xl border border-white/10 bg-panel px-4 py-3 text-left text-sm text-muted transition-colors hover:border-primary/40 hover:text-ink"
            >
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
