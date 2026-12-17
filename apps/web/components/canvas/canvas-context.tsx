"use client";

import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { apiFetch, errorMessage } from "@/components/chat/api-fetch";
import { CanvasEditor } from "./canvas-editor";

interface CanvasCtx {
  /** Opens an existing canvas in the side panel. */
  openCanvas: (id: string) => void;
  /** Creates a canvas from some text/code (e.g. an answer or a code block) and opens it. */
  openFromContent: (input: { content: string; language?: string; title?: string }) => Promise<void>;
}

const Ctx = createContext<CanvasCtx | null>(null);

/** Null outside the chat (e.g. on the research page): "Open in canvas" buttons hide themselves. */
export function useCanvas(): CanvasCtx | null {
  return useContext(Ctx);
}

const MIN_W = 360;

/**
 * ✍️ Canvas side panel (build prompt §11.6): on desktop a resizable right column next to the chat,
 * on phones a full-screen sheet.
 */
export function CanvasProvider({ children }: { children: ReactNode }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [width, setWidth] = useState(560);
  const pathname = usePathname();
  const conversationId = pathname.startsWith("/chat/") ? pathname.slice("/chat/".length) : null;
  const dragging = useRef(false);

  const openCanvas = useCallback((id: string) => {
    setError(null);
    setOpenId(id);
  }, []);

  const openFromContent = useCallback(
    async (input: { content: string; language?: string; title?: string }) => {
      setError(null);
      const res = await apiFetch("/api/canvas", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...input, conversationId }),
      });
      if (!res.ok) return setError(await errorMessage(res));
      const { canvas } = (await res.json()) as { canvas: { id: string } };
      setOpenId(canvas.id);
    },
    [conversationId],
  );

  const value = useMemo(() => ({ openCanvas, openFromContent }), [openCanvas, openFromContent]);

  return (
    <Ctx.Provider value={value}>
      <div className="flex h-full min-w-0">
        <div className="min-w-0 flex-1">{children}</div>
        {openId && (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize canvas"
              className="hidden w-1.5 cursor-col-resize bg-white/5 hover:bg-primary/40 md:block"
              onPointerDown={(e) => {
                dragging.current = true;
                (e.target as HTMLElement).setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                if (!dragging.current) return;
                setWidth(Math.min(Math.max(MIN_W, window.innerWidth - e.clientX), window.innerWidth * 0.75));
              }}
              onPointerUp={() => {
                dragging.current = false;
              }}
            />
            <aside
              aria-label="Canvas"
              className="fixed inset-0 z-50 bg-bg md:static md:z-auto md:shrink-0 md:border-l md:border-white/10"
              style={{ width: typeof window !== "undefined" && window.innerWidth >= 768 ? width : undefined }}
            >
              <CanvasEditor id={openId} onClose={() => setOpenId(null)} compact />
            </aside>
          </>
        )}
      </div>
      {error && (
        <div role="alert" className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-full bg-fail/90 px-4 py-2 text-sm text-white">
          {error}
        </div>
      )}
    </Ctx.Provider>
  );
}
