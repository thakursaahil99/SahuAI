"use client";

import { usePathname } from "next/navigation";
import { CanvasProvider } from "@/components/canvas/canvas-context";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { ConversationListItem, PublicUser, VoiceFeatures } from "@sahu/shared";
import { SessionHint } from "@/components/home/session-resume";
import { Sidebar } from "./sidebar";

/**
 * Client shell around every /chat page: owns the conversation list shown in
 * the sidebar, so the chat view can add/rename/bump entries without a reload.
 */

export interface Features {
  /** Web search configured on this server (SearXNG or DuckDuckGo) → show the 🌐 Search toggle. */
  search: boolean;
  /** Phase 7: whisper.cpp / Piper configured → 🎤 / 🔊 buttons. Absent = both off. */
  voice?: VoiceFeatures;
  /** Phase 12: the model can call tools → show the 🤖 Agent toggle. */
  agent?: boolean;
  /** Phase 14: a vision model is installed → 📷 photo button. */
  vision?: boolean;
  /** Phase 14: the GPU image service is up → 🎨 Images link. */
  imageGen?: boolean;
}

interface ShellContext {
  user: PublicUser;
  features: Features;
  conversations: ConversationListItem[];
  /** Add or update an entry and move it to the top (newest activity). */
  upsert: (item: { id: string; title?: string }) => void;
  rename: (id: string, title: string) => void;
  remove: (id: string) => void;
  openSidebar: () => void;
}

const Ctx = createContext<ShellContext | null>(null);

export function useShell(): ShellContext {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useShell must be used inside <ChatShell>");
  return ctx;
}

export function ChatShell({
  user,
  features,
  initialConversations,
  children,
}: {
  user: PublicUser;
  features: Features;
  initialConversations: ConversationListItem[];
  children: ReactNode;
}) {
  const [conversations, setConversations] = useState(initialConversations);
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  // Close the mobile drawer whenever the user navigates, or presses Escape.
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const upsert = useCallback((item: { id: string; title?: string }) => {
    setConversations((list) => {
      const existing = list.find((c) => c.id === item.id);
      const next: ConversationListItem = {
        id: item.id,
        title: item.title ?? existing?.title ?? "New chat",
        updatedAt: new Date().toISOString(),
      };
      return [next, ...list.filter((c) => c.id !== item.id)];
    });
  }, []);

  const rename = useCallback((id: string, title: string) => {
    setConversations((list) => list.map((c) => (c.id === id ? { ...c, title } : c)));
  }, []);

  const remove = useCallback((id: string) => {
    setConversations((list) => list.filter((c) => c.id !== id));
  }, []);

  const openSidebar = useCallback(() => setOpen(true), []);

  const value = useMemo(
    () => ({ user, features, conversations, upsert, rename, remove, openSidebar }),
    [user, features, conversations, upsert, rename, remove, openSidebar],
  );

  return (
    <Ctx.Provider value={value}>
      <SessionHint />
      <div className="flex h-dvh">
        {/* Desktop: fixed column. Mobile: slide-in drawer. */}
        <div className="hidden w-72 shrink-0 border-r border-white/5 md:block">
          <Sidebar />
        </div>
        {open && (
          <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-modal="true" aria-label="Chats">
            <button
              type="button"
              aria-label="Close sidebar"
              className="absolute inset-0 bg-black/60 backdrop-blur-sm"
              onClick={() => setOpen(false)}
            />
            <div className="drawer-in absolute inset-y-0 left-0 w-[85vw] max-w-80 border-r border-white/10 bg-bg shadow-2xl">
              <Sidebar onClose={() => setOpen(false)} />
            </div>
          </div>
        )}
        <div className="min-w-0 flex-1">
          <CanvasProvider>{children}</CanvasProvider>
        </div>
      </div>
    </Ctx.Provider>
  );
}
