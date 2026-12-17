"use client";

import { useCallback, useRef, useState } from "react";
import {
  createSseParser,
  toChatEvent,
  type AgentStep,
  type ChatAction,
  type ChatRequestInput,
  type ChatSource,
  type ChatStatusStep,
  type DocSource,
  type Feedback,
  type SearchMode,
  type StoredMessage,
} from "@sahu/shared";
import { apiFetch, errorMessage } from "./api-fetch";

export type MessageState = "streaming" | "done" | "stopped" | "error";

export interface UIMessage {
  /** Stable React key (client-made). */
  id: string;
  /** Database id, once the server has saved the message. Needed for 👍/👎 and regenerate. */
  serverId?: string;
  role: "user" | "assistant";
  content: string;
  state: MessageState;
  /** What the server says it's doing before the first token. */
  step?: ChatStatusStep;
  queuePosition?: number;
  /** Pages being read during web search ("📖 Reading 4 sources…"). */
  readingCount?: number;
  /** Web sources for this answer (Phase 3). */
  sources?: ChatSource[];
  /** Document passages given to the model (Phase 4). */
  docSources?: DocSource[];
  /** 🤖 Agent mode: what Sahu did (Phase 12). */
  agentSteps?: AgentStep[];
  /** 📷 Photos sent with a user message (Phase 14). */
  images?: string[];
  error?: string;
  stats?: { tokensOut: number; latencyMs: number };
  feedback?: Feedback | null;
  /** The user's own better version of a 👎 answer (Phase 18). */
  betterAnswer?: string | null;
}

export interface ChatCallbacks {
  /** The server created a new conversation for the first message. */
  onConversationStarted?: (id: string, firstMessage: string) => void;
  /** Auto-generated title arrived. */
  onTitle?: (id: string, title: string) => void;
  /** An answer finished in this conversation (bump it in the sidebar). */
  onActivity?: (id: string) => void;
}

export interface RunOptions {
  deepThink: boolean;
  search: SearchMode;
  /** Attached documents to search for this turn (Phase 4). */
  documentIds?: string[];
  /** Knowledge bases to search for this turn. */
  knowledgeBaseIds?: string[];
  /** @mentioned library files, for this message only. */
  mentionedDocumentIds?: string[];
  /** 🤖 Agent mode (Phase 12): tools over several steps. */
  agent?: boolean;
  /** 📷 Photos for this turn (Phase 14), shrunk data URLs. */
  images?: string[];
  /** 🤖 Custom Sahu Agent for a new chat (Phase 16). */
  agentId?: string | null;
}

/** crypto.randomUUID only exists on https/localhost; plain-http LAN testing needs a fallback. */
function uid(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function fromStored(m: StoredMessage): UIMessage {
  return {
    id: m.id,
    serverId: m.id,
    role: m.role,
    content: m.content,
    state: m.stopped ? "stopped" : "done",
    feedback: m.feedback,
    betterAnswer: m.betterAnswer,
    sources: m.sources,
    docSources: m.docSources,
    agentSteps: m.agentSteps,
    images: m.images?.length ? m.images : undefined,
    stats: m.tokensOut && m.latencyMs ? { tokensOut: m.tokensOut, latencyMs: m.latencyMs } : undefined,
  };
}

const RECOVER_POLL_MS = 3000;
const RECOVER_MAX_MS = 6 * 60_000;

/**
 * After a dropped connection: polls the conversation until the server has saved the answer.
 * Returns null if it never shows up (or the user stopped / left).
 */
async function recoverSavedAnswer(conversationId: string, messageId: string, signal: AbortSignal): Promise<UIMessage | null> {
  const deadline = Date.now() + RECOVER_MAX_MS;
  while (Date.now() < deadline && !signal.aborted) {
    await new Promise((r) => setTimeout(r, RECOVER_POLL_MS));
    if (signal.aborted) return null;
    try {
      const res = await apiFetch(`/api/conversations/${conversationId}`, { cache: "no-store", signal });
      if (res.status === 404) return null; // conversation deleted
      if (!res.ok) continue;
      const body = (await res.json()) as { messages?: StoredMessage[] };
      const saved = body.messages?.find((m) => m.id === messageId);
      if (saved) return fromStored(saved);
    } catch {
      /* still offline: keep trying */
    }
  }
  return null;
}

export function useChat(opts: { conversationId: string | null; initialMessages: StoredMessage[] } & ChatCallbacks) {
  const [messages, setMessagesState] = useState<UIMessage[]>(() => opts.initialMessages.map(fromStored));
  const [isStreaming, setStreaming] = useState(false);
  // Mirror of `messages` so callbacks can read the latest list synchronously.
  const messagesRef = useRef<UIMessage[]>(messages);
  const abortRef = useRef<AbortController | null>(null);
  /** Server id of the answer being generated, so Stop can cancel it on the server. */
  const activeServerIdRef = useRef<string | null>(null);
  const conversationIdRef = useRef<string | null>(opts.conversationId);
  // Latest callbacks without re-creating every handler.
  const cbRef = useRef<ChatCallbacks>(opts);
  cbRef.current = opts;

  const setMessages = useCallback((next: UIMessage[] | ((prev: UIMessage[]) => UIMessage[])) => {
    const value = typeof next === "function" ? next(messagesRef.current) : next;
    messagesRef.current = value;
    setMessagesState(value);
  }, []);

  const patch = useCallback(
    (id: string, fn: (m: UIMessage) => UIMessage) => setMessages((ms) => ms.map((m) => (m.id === id ? fn(m) : m))),
    [setMessages],
  );

  /** Streams one assistant answer. `userId` is the UI id of the user message being answered. */
  const run = useCallback(
    async (userId: string, text: string, action: ChatAction, opts: RunOptions) => {
      const assistantId = uid();
      setMessages((ms) => [...ms, { id: assistantId, role: "assistant", content: "", state: "streaming" }]);

      const ac = new AbortController();
      abortRef.current = ac;
      setStreaming(true);

      // Tokens arrive faster than React should re-render; batch them per animation frame.
      let pending = "";
      let frame = 0;
      const flushTokens = () => {
        frame = 0;
        if (!pending) return;
        const chunk = pending;
        pending = "";
        patch(assistantId, (m) => ({ ...m, content: m.content + chunk, step: undefined, queuePosition: undefined }));
      };

      let outcome: { state: MessageState; error?: string; stats?: UIMessage["stats"] } | null = null;
      let finalized = false;
      /** Set once the server has accepted the turn (meta event): the answer is then saved even if we disconnect. */
      let assistantServerId: string | undefined;
      let dropped = false;
      /** Ends the answer in the UI. Runs at `done` (the stream stays open for the title) or at stream end. */
      const finalize = () => {
        if (finalized) return;
        finalized = true;
        if (frame) cancelAnimationFrame(frame);
        flushTokens();
        const final =
          outcome ??
          (ac.signal.aborted
            ? { state: "stopped" as const }
            : { state: "error" as const, error: "The connection dropped midway — please try again." });
        patch(assistantId, (m) => ({ ...m, ...final, step: undefined, queuePosition: undefined }));
        if (abortRef.current === ac) {
          abortRef.current = null;
          activeServerIdRef.current = null;
          setStreaming(false);
        }
        const cid = conversationIdRef.current;
        if (cid && final.state !== "error") cbRef.current.onActivity?.(cid);
      };

      try {
        const body: ChatRequestInput = {
          conversationId: conversationIdRef.current,
          message: text,
          action,
          search: opts.search,
          deepThink: opts.deepThink,
          documentIds: opts.documentIds ?? [],
          knowledgeBaseIds: opts.knowledgeBaseIds ?? [],
          mentionedDocumentIds: opts.mentionedDocumentIds ?? [],
          agent: opts.agent ?? false,
          images: opts.images ?? [],
          agentId: opts.agentId ?? null,
        };
        const res = await apiFetch("/api/chat", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
          signal: ac.signal,
        });
        if (!res.ok || !res.body) throw new Error(await errorMessage(res));

        const parser = createSseParser(({ event, data }) => {
          const e = toChatEvent(event, data);
          if (!e) return;
          switch (e.event) {
            case "meta": {
              const isNew = conversationIdRef.current === null;
              conversationIdRef.current = e.data.conversationId;
              patch(userId, (m) => ({ ...m, serverId: e.data.userMessageId }));
              patch(assistantId, (m) => ({ ...m, serverId: e.data.messageId }));
              assistantServerId = e.data.messageId;
              activeServerIdRef.current = e.data.messageId;
              if (isNew) cbRef.current.onConversationStarted?.(e.data.conversationId, text);
              break;
            }
            case "status":
              patch(assistantId, (m) => ({
                ...m,
                step: e.data.step,
                queuePosition: e.data.position,
                readingCount: e.data.count ?? m.readingCount,
              }));
              break;
            case "token":
              pending += e.data.t;
              if (!frame) frame = requestAnimationFrame(flushTokens);
              break;
            case "replace":
              // Guardrails took the streamed answer back.
              pending = "";
              patch(assistantId, (m) => ({ ...m, content: e.data.text, agentSteps: undefined }));
              break;
            case "done":
              outcome = { state: "done", stats: { tokensOut: e.data.tokensOut, latencyMs: e.data.latencyMs } };
              finalize();
              break;
            case "error":
              outcome = { state: "error", error: e.data.message };
              break;
            case "title":
              cbRef.current.onTitle?.(e.data.conversationId, e.data.title);
              break;
            case "sources":
              patch(assistantId, (m) => ({ ...m, sources: e.data }));
              break;
            case "documents":
              patch(assistantId, (m) => ({ ...m, docSources: e.data }));
              break;
            case "step": {
              const step = e.data;
              patch(assistantId, (m) => ({
                ...m,
                agentSteps: [...(m.agentSteps ?? []).filter((s) => s.n !== step.n), step].sort((a, b) => a.n - b.n),
              }));
              break;
            }
          }
        });

        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          parser.push(value);
        }
        parser.end();
      } catch (err) {
        if (!ac.signal.aborted && !finalized && assistantServerId && conversationIdRef.current) {
          // The connection dropped mid-answer (phone locked, network switch…). The server keeps
          // going and saves the answer: fetch it instead of showing an error.
          dropped = true;
        } else if (!ac.signal.aborted && !finalized) {
          outcome = {
            state: "error",
            error:
              err instanceof Error && err.message !== "Failed to fetch" && err.name !== "TypeError"
                ? err.message
                : "Couldn't connect to the server 📡",
          };
        }
      } finally {
        if (dropped) {
          flushTokens();
          const found = await recoverSavedAnswer(conversationIdRef.current!, assistantServerId!, ac.signal);
          if (found) {
            outcome = { state: found.state, stats: found.stats };
            patch(assistantId, (m) => ({ ...m, content: found.content, sources: found.sources, docSources: found.docSources, agentSteps: found.agentSteps }));
          } else if (!ac.signal.aborted) {
            outcome = { state: "error", error: "The connection dropped and the answer couldn't be loaded — please try again." };
          }
        }
        finalize();
      }
    },
    [patch, setMessages],
  );

  const send = useCallback(
    (text: string, opts: RunOptions) => {
      const trimmed = text.trim();
      if (!trimmed || abortRef.current) return;
      const userId = uid();
      setMessages((ms) => [...ms, { id: userId, role: "user", content: trimmed, state: "done", images: opts.images?.length ? opts.images : undefined }]);
      void run(userId, trimmed, "send", opts);
    },
    [run, setMessages],
  );

  /** Re-asks the last user message (optionally with new text), dropping everything after it. */
  const rerunLast = useCallback(
    (opts: RunOptions, newText?: string) => {
      if (abortRef.current) return;
      const ms = messagesRef.current;
      const idx = ms.findLastIndex((m) => m.role === "user");
      if (idx === -1) return;
      const prev = ms[idx]!;
      const content = newText?.trim() || prev.content;
      setMessages([...ms.slice(0, idx), { ...prev, content }]);
      // Never saved (e.g. the daily limit blocked it)? Then it's a fresh send, not a rewind.
      const action: ChatAction = prev.serverId && conversationIdRef.current ? (newText ? "edit" : "regenerate") : "send";
      // A rewind reuses the photos saved with the message; a fresh send must carry them again.
      void run(prev.id, content, action, action === "send" ? { ...opts, images: prev.images } : opts);
    },
    [run, setMessages],
  );

  /** Stop button: cancel on the server too (a plain disconnect no longer stops the answer). */
  const stop = useCallback(() => {
    const messageId = activeServerIdRef.current;
    if (messageId) {
      void apiFetch("/api/chat/stop", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ messageId }),
        keepalive: true,
      }).catch(() => {});
    }
    abortRef.current?.abort();
  }, []);

  /** Back to an empty new chat (used when "Nayi chat" lands on this same view). */
  const reset = useCallback(() => {
    abortRef.current?.abort();
    conversationIdRef.current = null;
    setMessages([]);
  }, [setMessages]);

  /** 👍 / 👎 (click again to clear). Optimistic; rolls back on failure. */
  const setFeedback = useCallback(
    async (id: string, value: Feedback) => {
      const msg = messagesRef.current.find((m) => m.id === id);
      if (!msg?.serverId) return;
      const before = msg.feedback ?? null;
      const next = before === value ? null : value;
      patch(id, (m) => ({ ...m, feedback: next }));
      const res = await apiFetch(`/api/messages/${msg.serverId}/feedback`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ value: next ?? 0 }),
      }).catch(() => null);
      if (!res?.ok) patch(id, (m) => ({ ...m, feedback: before }));
    },
    [patch],
  );

  return {
    messages,
    isStreaming,
    conversationId: conversationIdRef.current,
    send,
    stop,
    reset,
    setFeedback,
    regenerate: (opts: RunOptions) => rerunLast(opts),
    editLast: (text: string, opts: RunOptions) => rerunLast(opts, text),
  };
}
