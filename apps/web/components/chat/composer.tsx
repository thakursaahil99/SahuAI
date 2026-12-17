"use client";

import { ArrowUp, Bot, Brain, Globe, Square } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { MAX_MESSAGE_CHARS, type SearchMode } from "@sahu/shared";
import type { ComposerFeatures, MentionSources } from "@/lib/composer/commands";
import { useComposerMenu } from "./composer-menu";

interface Props {
  busy: boolean;
  deepThink: boolean;
  onDeepThinkChange: (v: boolean) => void;
  /** 🤖 Agent mode; null = not available on this server (toggle hidden). */
  agent?: boolean | null;
  onAgentChange?: (v: boolean) => void;
  /** null = web search not available on this server (toggle hidden). */
  search: SearchMode | null;
  onSearchChange: (m: SearchMode) => void;
  /** Returns a message when it couldn't be sent (shown under the box; the text stays). */
  onSend: (text: string, sources: MentionSources) => Promise<string | null>;
  /** Turns on "/" commands and "@" mentions, for what this server can do. */
  commands?: ComposerFeatures;
  onStop: () => void;
  /** Shown above the text box (e.g. attached-file chips). */
  attachments?: ReactNode;
  /** Extra buttons at the start of the toolbar (e.g. 📎, 📚). */
  tools?: ReactNode;
  /** Set = sending is on hold, with the reason shown as the button's hint. */
  blockedReason?: string | null;
  /** Files dropped or pasted into the composer. Absent = files are ignored. */
  onFiles?: (files: File[]) => void;
  /** Text to add to the box (e.g. from 🎤 dictation). A new `id` adds it again. */
  appendText?: { text: string; id: number } | null;
}

const NEXT_SEARCH: Record<SearchMode, SearchMode> = { auto: "on", on: "off", off: "auto" };
const SEARCH_LABEL: Record<SearchMode, { text: string; hint: string }> = {
  auto: { text: "Search: Auto", hint: "Sahu decides when a web search is needed (news, prices, today's events)" },
  on: { text: "Search: On", hint: "Search the web for every question and answer with sources" },
  off: { text: "Search: Off", hint: "Web search off. Only the model's own knowledge" },
};

export function Composer({
  busy,
  deepThink,
  onDeepThinkChange,
  agent = null,
  onAgentChange,
  search,
  onSearchChange,
  onSend,
  commands,
  onStop,
  attachments,
  tools,
  blockedReason,
  onFiles,
  appendText,
}: Props) {
  const [dragging, setDragging] = useState(false);
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const sending = useRef(false);
  const menu = useComposerMenu({ text, setText, box: ref, features: commands });

  // Dictated text lands after whatever is typed already; the cursor goes to the end.
  useEffect(() => {
    if (!appendText?.text) return;
    setText((t) => (t.trim() ? `${t.replace(/\s+$/, "")} ${appendText.text}` : appendText.text));
    const el = ref.current;
    if (el) {
      el.focus();
      requestAnimationFrame(() => el.setSelectionRange(el.value.length, el.value.length));
    }
  }, [appendText]);

  // Text typed before the page finished loading (slow phone + tunnel) is in the box but not in
  // React state, which would leave Send disabled. Pick it up once, on mount.
  useEffect(() => {
    const typed = ref.current?.value;
    if (typed) setText((t) => t || typed);
  }, []);

  // Auto-grow up to ~8 lines.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);

  const tooLong = text.length > MAX_MESSAGE_CHARS;
  const canSend = !busy && !blockedReason && text.trim().length > 0 && !tooLong;

  const submit = () => {
    if (!canSend || sending.current) return;
    sending.current = true;
    const typed = text;
    setText("");
    setNotice(null);
    void menu
      .sourcesFor(typed)
      .then((sources) => onSend(typed, sources))
      .catch(() => "Couldn't connect to the server 📡")
      .then((problem) => {
        sending.current = false;
        if (!problem) return;
        setNotice(problem);
        setText((now) => now || typed);
      });
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      onDragOver={(e) => {
        if (!onFiles || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        if (!onFiles) return;
        e.preventDefault();
        setDragging(false);
        const files = Array.from(e.dataTransfer.files);
        if (files.length) onFiles(files);
      }}
      className={`relative rounded-3xl border bg-panel p-2 shadow-2xl shadow-black/40 backdrop-blur focus-within:border-primary/50 ${
        dragging ? "border-primary-2 ring-2 ring-primary-2/40" : "border-white/10"
      }`}
    >
      {menu.menu}
      {notice && (
        <p role="alert" className="px-3 pt-1 pb-2 text-sm text-warn">
          {notice}
        </p>
      )}
      {attachments}
      <label htmlFor="composer" className="sr-only">
        Ask Sahu
      </label>
      <textarea
        id="composer"
        ref={ref}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setNotice(null);
          menu.onCaret(e.target.selectionStart);
        }}
        onSelect={(e) => menu.onCaret(e.currentTarget.selectionStart)}
        role="combobox"
        aria-autocomplete="list"
        {...menu.inputProps}
        onPaste={(e) => {
          if (!onFiles) return;
          const files = Array.from(e.clipboardData.files);
          if (!files.length) return;
          e.preventDefault();
          onFiles(files);
        }}
        onKeyDown={(e) => {
          if (menu.onKeyDown(e)) return;
          // Enter sends, Shift+Enter = new line. Skip while an IME (e.g. Hindi keyboard) is composing.
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          }
        }}
        rows={1}
        placeholder={commands ? "Ask anything… or type / and @" : "Ask anything… in English, Hindi or Hinglish"}
        // 16px minimum so iOS Safari doesn't zoom in on focus.
        className="block max-h-[220px] w-full resize-none bg-transparent px-3 py-2 text-base outline-none placeholder:text-muted/70"
      />
      <div className="flex items-center justify-between gap-2 px-1 pt-1">
        <div className="flex flex-wrap items-center gap-2">
        {tools}
        {search && (
          <button
            type="button"
            onClick={() => onSearchChange(NEXT_SEARCH[search])}
            title={SEARCH_LABEL[search].hint}
            aria-label={`${SEARCH_LABEL[search].text}. Press to change`}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm ring-1 transition-colors ${
              search === "on"
                ? "bg-primary-2/15 text-primary-2 ring-primary-2/50"
                : search === "auto"
                  ? "text-ink ring-white/20 hover:ring-white/40"
                  : "text-muted ring-white/10 hover:text-ink"
            }`}
          >
            <Globe className="size-4" aria-hidden />
            {SEARCH_LABEL[search].text}
          </button>
        )}
        <button
          type="button"
          aria-pressed={deepThink}
          onClick={() => onDeepThinkChange(!deepThink)}
          title="For hard questions: slower, but more carefully reasoned answers"
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm ring-1 transition-colors ${
            deepThink ? "bg-accent/15 text-accent ring-accent/50" : "text-muted ring-white/10 hover:text-ink"
          }`}
        >
          <Brain className="size-4" aria-hidden />
          Deep think
        </button>
        {agent !== null && (
          <button
            type="button"
            aria-pressed={agent}
            onClick={() => onAgentChange?.(!agent)}
            title="Agent: Sahu can search, read pages, calculate, check your documents and make files, step by step (slower)"
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm ring-1 transition-colors ${
              agent ? "bg-ok/15 text-ok ring-ok/50" : "text-muted ring-white/10 hover:text-ink"
            }`}
          >
            <Bot className="size-4" aria-hidden />
            Agent
          </button>
        )}
        </div>

        <div className="flex items-center gap-2">
          {text.length > MAX_MESSAGE_CHARS - 500 && (
            <span className={`font-mono text-xs ${tooLong ? "text-fail" : "text-muted"}`} aria-live="polite">
              {text.length}/{MAX_MESSAGE_CHARS}
            </span>
          )}
          {busy ? (
            <button
              type="button"
              onClick={onStop}
              aria-label="Stop"
              className="grid size-10 place-items-center rounded-full bg-ink text-bg hover:opacity-90"
            >
              <Square className="size-4 fill-current" aria-hidden />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!canSend}
              aria-label={blockedReason ?? "Send"}
              title={blockedReason ?? undefined}
              className="grid size-10 place-items-center rounded-full bg-gradient-to-br from-primary to-primary-2 text-white transition-opacity disabled:opacity-30"
            >
              <ArrowUp className="size-5" aria-hidden />
            </button>
          )}
        </div>
      </div>
    </form>
  );
}
