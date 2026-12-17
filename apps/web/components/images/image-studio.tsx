"use client";

import { ArrowLeft, Download, Loader2, Sparkles } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { apiFetch, errorMessage } from "@/components/chat/api-fetch";
import { takePendingPrompt } from "@/lib/greeting";

type Size = "square" | "portrait" | "landscape";

/** 🎨 Prompt → picture (kept in this tab only; download to keep it). */
export function ImageStudio({ detail }: { detail: string }) {
  const [prompt, setPrompt] = useState("");
  const [size, setSize] = useState<Size>("square");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [images, setImages] = useState<{ src: string; prompt: string; seconds: number }[]>([]);

  // "/image a red fort" typed in the chat lands here, ready to check and send.
  useEffect(() => {
    const pending = takePendingPrompt();
    if (pending) setPrompt(pending.text.slice(0, 1000));
  }, []);

  const make = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || prompt.trim().length < 3) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch("/api/images", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt: prompt.trim(), size }),
      });
      if (!res.ok) throw new Error(await errorMessage(res));
      const out = (await res.json()) as { image: string; seconds: number };
      setImages((xs) => [{ src: out.image, prompt: prompt.trim(), seconds: out.seconds }, ...xs].slice(0, 12));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't make the image");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-dvh pb-12">
      <header className="mx-auto flex max-w-3xl items-center gap-3 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-4">
        <Link href="/chat" aria-label="Back to chat" className="rounded-full p-2 text-muted hover:text-ink">
          <ArrowLeft className="size-5" aria-hidden />
        </Link>
        <div>
          <h1 className="text-xl font-semibold">🎨 Images</h1>
          <p className="text-xs text-muted">{detail}</p>
        </div>
      </header>
      <main className="mx-auto flex max-w-3xl flex-col gap-4 px-4">
        <form onSubmit={make} className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-panel p-4">
          <label htmlFor="ip" className="text-sm font-medium">
            Describe the picture
          </label>
          <textarea
            id="ip"
            rows={3}
            maxLength={1000}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="e.g. A cosy tea stall in the hills at sunrise, watercolour style"
            className="w-full resize-y rounded-xl bg-black/20 p-3 text-sm outline-none ring-1 ring-white/10 focus:ring-primary"
          />
          <div className="flex flex-wrap items-center gap-2">
            {(["square", "portrait", "landscape"] as const).map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={size === s}
                onClick={() => setSize(s)}
                className={`rounded-full px-3 py-1.5 text-sm capitalize ring-1 ${size === s ? "bg-primary/20 ring-primary/60" : "text-muted ring-white/10"}`}
              >
                {s}
              </button>
            ))}
            <button
              type="submit"
              disabled={busy || prompt.trim().length < 3}
              className="ml-auto inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Sparkles className="size-4" aria-hidden />}
              {busy ? "Making…" : "Make image"}
            </button>
          </div>
          {error && (
            <p role="alert" className="text-sm text-fail">
              {error}
            </p>
          )}
        </form>
        <ul className="grid gap-4 sm:grid-cols-2">
          {images.map((img, i) => (
            <li key={i} className="overflow-hidden rounded-2xl border border-white/10 bg-panel">
              {/* eslint-disable-next-line @next/next/no-img-element -- data URL from our own service */}
              <img src={img.src} alt={img.prompt} className="w-full" />
              <div className="flex items-center gap-2 p-3 text-xs text-muted">
                <span className="min-w-0 flex-1 truncate" title={img.prompt}>
                  {img.prompt} · {img.seconds}s
                </span>
                <a href={img.src} download={`sahu-image-${i + 1}.png`} className="inline-flex items-center gap-1 hover:text-ink">
                  <Download className="size-4" aria-hidden /> PNG
                </a>
              </div>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted">Images aren&apos;t saved on the server — download the ones you want to keep.</p>
      </main>
    </div>
  );
}
