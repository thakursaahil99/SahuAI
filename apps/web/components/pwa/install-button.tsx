"use client";

import { Download, Share, SquarePlus, X } from "lucide-react";
import { useEffect, useState } from "react";

/** Chrome/Edge/Android fire this before showing their own install UI. Not in TS's DOM lib yet. */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

type Mode = "hidden" | "prompt" | "ios";

function isStandalone(): boolean {
  return (
    matchMedia("(display-mode: standalone)").matches ||
    // iOS Safari
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function isIosSafari(): boolean {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
  return ios && /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua);
}

/**
 * "Install Sahu AI" (build prompt §4.8): uses the browser's install prompt where
 * available, and shows Add-to-Home-Screen steps on iPhone/iPad Safari.
 * Renders nothing once the app is installed or when installing isn't possible.
 */
export function InstallButton({ className = "" }: { className?: string }) {
  const [mode, setMode] = useState<Mode>("hidden");
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [showIosHelp, setShowIosHelp] = useState(false);

  useEffect(() => {
    if (isStandalone()) return;
    if (isIosSafari()) setMode("ios");

    const onPrompt = (e: Event) => {
      e.preventDefault(); // keep it for our own button
      setDeferred(e as BeforeInstallPromptEvent);
      setMode("prompt");
    };
    const onInstalled = () => {
      setDeferred(null);
      setMode("hidden");
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (mode === "hidden") return null;

  const onClick = async () => {
    if (mode === "ios") return setShowIosHelp(true);
    if (!deferred) return;
    await deferred.prompt();
    const { outcome } = await deferred.userChoice;
    setDeferred(null);
    if (outcome === "accepted") setMode("hidden");
  };

  return (
    <>
      <button
        type="button"
        onClick={onClick}
        className={`inline-flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-medium ring-1 ring-primary/40 hover:bg-primary/10 ${className}`}
      >
        <Download className="size-4" aria-hidden />
        Install Sahu AI
      </button>

      {showIosHelp && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-labelledby="ios-install-title">
          <button type="button" aria-label="Close" className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setShowIosHelp(false)} />
          <div className="relative m-3 w-full max-w-sm rounded-3xl border border-white/10 bg-panel p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl backdrop-blur-xl">
            <button
              type="button"
              onClick={() => setShowIosHelp(false)}
              aria-label="Close"
              className="absolute top-3 right-3 rounded-full p-2 text-muted hover:text-ink"
            >
              <X className="size-5" aria-hidden />
            </button>
            <h2 id="ios-install-title" className="text-lg font-semibold">
              Install on iPhone
            </h2>
            <ol className="mt-4 space-y-3 text-sm">
              <li className="flex items-center gap-3">
                <span className="grid size-8 place-items-center rounded-full bg-white/5">1</span>
                Tap the <Share className="inline size-4 text-primary-2" aria-label="Share" /> Share button below
              </li>
              <li className="flex items-center gap-3">
                <span className="grid size-8 place-items-center rounded-full bg-white/5">2</span>
                <span>
                  <SquarePlus className="inline size-4 text-primary-2" aria-hidden /> Choose &ldquo;Add to Home Screen&rdquo;
                </span>
              </li>
              <li className="flex items-center gap-3">
                <span className="grid size-8 place-items-center rounded-full bg-white/5">3</span>
                Tap &ldquo;Add&rdquo;. Sahu AI will appear on your home screen 🎉
              </li>
            </ol>
          </div>
        </div>
      )}
    </>
  );
}
