"use client";

import { Pencil, RotateCcw, Square, ThumbsDown, ThumbsUp } from "lucide-react";
import { MessagePhotos } from "./photos";
import { OpenInCanvasButton } from "@/components/canvas/open-button";
import { useState } from "react";
import { MAX_MESSAGE_CHARS, type Feedback } from "@sahu/shared";
import { SahuOrb, type OrbState } from "@/components/orb/sahu-orb";
import dynamic from "next/dynamic";
import { BetterAnswer } from "./better-answer";
import { CopyButton } from "./copy-button";
import { SpeakButton } from "./voice";

/**
 * react-markdown + KaTeX + generative UI are the heaviest part of the chat page,
 * so they load as their own chunk, off the critical path (saved chats are still
 * server-rendered). The chunk is prefetched as soon as this module runs in the
 * browser, so it is ready long before the first streamed token.
 */
const loadMarkdown = () => import("./markdown").then((m) => m.Markdown);
const Markdown = dynamic(loadMarkdown);
if (typeof window !== "undefined") void loadMarkdown();
import { DocSourceCards, SourceCards } from "./sources";
import type { UIMessage } from "./use-chat";
import { AgentSteps } from "./agent-steps";

interface Props {
  message: UIMessage;
  /** Last user message: can be edited and re-sent. */
  canEdit: boolean;
  /** Last assistant message: can be regenerated. */
  canRegenerate: boolean;
  busy: boolean;
  onEdit: (text: string) => void;
  onRegenerate: () => void;
  onFeedback: (value: Feedback) => void;
  /** Read-aloud (Piper) is set up on this server → 🔊 button on answers. */
  canSpeak?: boolean;
}

export function Message(props: Props) {
  return props.message.role === "user" ? <UserMessage {...props} /> : <AssistantMessage {...props} />;
}

function UserMessage({ message, canEdit, busy, onEdit }: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);

  if (editing) {
    const valid = draft.trim().length > 0 && draft.length <= MAX_MESSAGE_CHARS;
    return (
      <div className="ml-auto w-full max-w-[85%] rounded-3xl border border-primary/40 bg-panel p-3">
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={Math.min(8, Math.max(2, draft.split("\n").length))}
          className="w-full resize-none bg-transparent text-base outline-none"
          aria-label="Edit message"
          autoFocus
        />
        <div className="mt-2 flex justify-end gap-2">
          <button type="button" onClick={() => setEditing(false)} className="rounded-full px-3 py-1.5 text-sm text-muted hover:text-ink">
            Cancel
          </button>
          <button
            type="button"
            disabled={!valid}
            onClick={() => {
              setEditing(false);
              onEdit(draft);
            }}
            className="rounded-full bg-primary px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40"
          >
            Save & send
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="group ml-auto flex max-w-[85%] flex-col items-end gap-1">
      {message.images && <MessagePhotos urls={message.images} />}
      <div className="rounded-3xl rounded-br-lg bg-primary/20 px-4 py-2.5 break-words whitespace-pre-wrap ring-1 ring-primary/30">
        {message.content}
      </div>
      {canEdit && !busy && (
        <div className="flex opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100">
          <CopyButton text={message.content} />
          <button
            type="button"
            onClick={() => {
              setDraft(message.content);
              setEditing(true);
            }}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-muted hover:bg-white/5 hover:text-ink"
          >
            <Pencil className="size-3.5" aria-hidden /> Edit
          </button>
        </div>
      )}
    </div>
  );
}

/** Orb avatar state: what Sahu is doing for this answer right now. */
function orbState(message: UIMessage): OrbState {
  if (message.state !== "streaming") return "idle";
  if (message.agentSteps?.some((s) => s.status === "running")) return "searching";
  if (message.step === "searching" || message.step === "reading" || message.step === "documents") return "searching";
  // Thinking until the first token, then "speaking" (pulse) while text streams.
  return message.content === "" ? "thinking" : "speaking";
}

function AssistantMessage({ message, canRegenerate, busy, onRegenerate, onFeedback, canSpeak }: Props) {
  const streaming = message.state === "streaming";
  const waiting = streaming && message.content === "";

  return (
    <div className="flex gap-3">
      <SahuOrb decorative size={28} state={orbState(message)} className="mt-1" />
      <div className="min-w-0 flex-1">
        {message.agentSteps && message.agentSteps.length > 0 && <AgentSteps steps={message.agentSteps} live={streaming} />}
        {waiting ? (
          <StatusLine message={message} />
        ) : (
          <div className={streaming ? "streaming" : undefined}>
            <Markdown text={message.content} sources={message.sources} docSources={message.docSources} streaming={streaming} />
          </div>
        )}

        {!waiting && message.docSources && message.docSources.length > 0 && (
          <DocSourceCards sources={message.docSources} />
        )}
        {!waiting && message.sources && message.sources.length > 0 && <SourceCards sources={message.sources} />}

        {message.state === "error" && (
          <div role="alert" className="mt-2 rounded-2xl border border-fail/40 bg-fail/10 px-4 py-3 text-sm">
            {message.error}
          </div>
        )}
        {message.state === "stopped" && (
          <p className="mt-1 inline-flex items-center gap-1 text-xs text-muted">
            <Square className="size-3" aria-hidden /> Stopped
          </p>
        )}

        {!streaming && (
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {message.content && <CopyButton text={message.content} />}
            {canSpeak && message.content && <SpeakButton text={message.content} />}
            {message.content && <OpenInCanvasButton text={message.content} />}
            {message.serverId && message.content && (
              <>
                <FeedbackButton active={message.feedback === 1} label="Good answer" onClick={() => onFeedback(1)}>
                  <ThumbsUp className="size-3.5" aria-hidden />
                </FeedbackButton>
                <FeedbackButton active={message.feedback === -1} label="Not helpful" onClick={() => onFeedback(-1)}>
                  <ThumbsDown className="size-3.5" aria-hidden />
                </FeedbackButton>
              </>
            )}
            {canRegenerate && !busy && (
              <button
                type="button"
                onClick={onRegenerate}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-muted hover:bg-white/5 hover:text-ink"
              >
                <RotateCcw className="size-3.5" aria-hidden /> Regenerate
              </button>
            )}
            {message.stats && message.stats.tokensOut > 0 && (
              <span className="px-2 font-mono text-[11px] text-muted/70">
                {message.stats.tokensOut} tokens · {(message.stats.latencyMs / 1000).toFixed(1)}s ·{" "}
                {(message.stats.tokensOut / Math.max(message.stats.latencyMs / 1000, 0.001)).toFixed(1)} tok/s
              </span>
            )}
          </div>
        )}
        {!streaming && message.feedback === -1 && message.serverId && <BetterAnswer messageId={message.serverId} answer={message.content} saved={message.betterAnswer ?? null} />}
      </div>
    </div>
  );
}

function StatusLine({ message }: { message: UIMessage }) {
  const text =
    message.step === "queued" && message.queuePosition
      ? `You're in the queue, position ${message.queuePosition}…`
      : message.step === "documents"
        ? message.readingCount
          ? `📄 Reading ${message.readingCount} documents…`
          : "📄 Reading documents…"
        : message.step === "searching"
        ? "🔎 Searching…"
        : message.step === "reading"
          ? message.readingCount
            ? `📖 Reading ${message.readingCount} sources…`
            : "📖 Reading sources…"
          : "Thinking…";
  return (
    <div className="flex h-7 items-center gap-2 text-sm text-muted">
      <span className="typing-dots" aria-hidden>
        <span />
        <span />
        <span />
      </span>
      {text}
    </div>
  );
}

function FeedbackButton({
  active,
  label,
  onClick,
  children,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      aria-label={label}
      title={label}
      className={`inline-flex items-center rounded-lg px-2 py-1 text-xs hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-primary ${
        active ? "text-primary-2" : "text-muted hover:text-ink"
      }`}
    >
      {children}
    </button>
  );
}
