"use client";

import type { MLCEngineInterface } from "@mlc-ai/web-llm";
import { ArrowLeft, ArrowUp, Cloud, Download, Loader2, Square, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Markdown } from "@/components/chat/markdown";
import { setPendingPrompt } from "@/lib/greeting";
import { DEVICE_MODELS, devicePrompt, needsServer, stripThinking, trimForDevice, type DeviceMessage, type DeviceModel } from "@/lib/offline/device";

/** Must match APP_CACHE in public/sw.js. */
const APP_CACHE = "sahu-offline-app";

type Support = { ok: true; f16: boolean } | { ok: false; why: string };

async function checkSupport(): Promise<Support> {
  if (!window.isSecureContext) return { ok: false, why: "On-device AI needs a secure (https) address." };
  const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<{ features: { has(f: string): boolean } } | null> } }).gpu;
  if (!gpu) return { ok: false, why: "This browser has no WebGPU. Try a recent Chrome or Edge, or Safari 26+." };
  const adapter = await gpu.requestAdapter().catch(() => null);
  if (!adapter) return { ok: false, why: "No usable graphics chip was found on this device." };
  return { ok: true, f16: adapter.features.has("shader-f16") };
}

/** Saves this page and the files it has loaded, so /offline opens with no connection. */
async function saveForOffline(): Promise<void> {
  if (!("caches" in window) || !navigator.onLine) return;
  const files = performance
    .getEntriesByType("resource")
    .map((e) => e.name)
    .filter((u) => {
      const url = new URL(u);
      return url.origin === location.origin && /^\/(?:_next\/static|fonts|icons)\//.test(url.pathname);
    });
  const page = await fetch("/offline", { cache: "no-store" });
  if (!page.ok || page.redirected) return;
  const cache = await caches.open(APP_CACHE);
  await cache.put("/offline", page);
  await Promise.allSettled([...new Set(files)].map(async (u) => (await cache.match(u)) ?? cache.add(u)));
}

const modelId = (m: DeviceModel, s: Support) => (s.ok && s.f16 ? m.f16 : m.f32);

/** 📴 Chat with a small model running on this device. Nothing typed here leaves the device. */
export function OfflineChat() {
  const [support, setSupport] = useState<Support | null>(null);
  const [downloaded, setDownloaded] = useState<string[]>([]);
  const [loading, setLoading] = useState<{ id: string; progress: number; text: string } | null>(null);
  const [active, setActive] = useState<DeviceModel | null>(null);
  const [messages, setMessages] = useState<DeviceMessage[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [hard, setHard] = useState<{ question: string; why: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [online, setOnline] = useState(true);
  const engine = useRef<MLCEngineInterface | null>(null);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    void (async () => {
      const s = await checkSupport();
      setSupport(s);
      if (!s.ok) return;
      const { hasModelInCache } = await import("@mlc-ai/web-llm");
      const have = await Promise.all(DEVICE_MODELS.map(async (m) => ((await hasModelInCache(modelId(m, s)).catch(() => false)) ? m.id : null)));
      const ids = have.filter((x): x is DeviceModel["id"] => x !== null);
      setDownloaded(ids);
      // Keep the saved copy of the page in step with the server's current version.
      if (ids.length) void saveForOffline().catch(() => undefined);
    })().catch((err: unknown) => setError(err instanceof Error ? err.message : "Couldn't check this device"));
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
      void engine.current?.unload();
      engine.current = null;
    };
  }, []);

  useEffect(() => end.current?.scrollIntoView({ block: "end" }), [messages, hard]);

  const start = async (m: DeviceModel) => {
    if (!support?.ok || loading) return;
    setError(null);
    setLoading({ id: m.id, progress: 0, text: "Starting…" });
    try {
      const { CreateMLCEngine } = await import("@mlc-ai/web-llm");
      await engine.current?.unload();
      engine.current = await CreateMLCEngine(modelId(m, support), {
        initProgressCallback: (p) => setLoading({ id: m.id, progress: p.progress, text: p.text }),
        logLevel: "WARN",
      });
      setActive(m);
      setDownloaded((d) => [...new Set([...d, m.id])]);
      // Ask the browser not to evict the model when the disk gets full.
      void navigator.storage?.persist?.().catch(() => undefined);
      await saveForOffline().catch(() => undefined);
    } catch (err) {
      console.error("[offline]", err);
      setError(`Couldn't start the model: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLoading(null);
    }
  };

  const remove = async (m: DeviceModel) => {
    if (!support?.ok) return;
    const { deleteModelAllInfoInCache } = await import("@mlc-ai/web-llm");
    await deleteModelAllInfoInCache(modelId(m, support)).catch(() => undefined);
    setDownloaded((d) => d.filter((x) => x !== m.id));
  };

  const answer = async (question: string) => {
    if (!engine.current || busy) return;
    setHard(null);
    setError(null);
    setBusy(true);
    const history: DeviceMessage[] = [...messages, { role: "user", content: question }];
    setMessages([...history, { role: "assistant", content: "" }]);
    try {
      const stream = await engine.current.chat.completions.create({
        stream: true,
        temperature: 0.6,
        max_tokens: 700,
        messages: [{ role: "system", content: devicePrompt(new Date()) }, ...trimForDevice(history)],
        ...(active?.id === "small" && { extra_body: { enable_thinking: false } }),
      });
      let raw = "";
      for await (const chunk of stream) {
        raw += chunk.choices[0]?.delta?.content ?? "";
        setMessages([...history, { role: "assistant", content: stripThinking(raw) }]);
      }
    } catch (err) {
      console.error("[offline]", err);
      setError("The model stopped. Your device may be low on graphics memory — try again or pick the smaller model.");
    } finally {
      setBusy(false);
    }
  };

  const send = () => {
    const question = text.trim();
    if (!question || busy || !active) return;
    setText("");
    const why = navigator.onLine ? needsServer(question) : null;
    if (why) setHard({ question, why });
    else void answer(question);
  };

  // Plain <a>, not <Link>: full page loads keep working from the offline cache.
  return (
    <div className="mx-auto flex min-h-dvh max-w-3xl flex-col px-4">
      <header className="flex items-center gap-3 pt-[max(1rem,env(safe-area-inset-top))] pb-4">
        <a href="/chat" aria-label="Back to chat" className="rounded-full p-2 text-muted hover:text-ink">
          <ArrowLeft className="size-5" aria-hidden />
        </a>
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold">📴 On-device chat</h1>
          <p className="text-xs text-muted">
            {active ? `${active.label} on this device · chats here are not saved or sent anywhere` : "Works without internet once a model is downloaded"}
          </p>
        </div>
      </header>

      <main className="flex flex-1 flex-col gap-4 pb-4">
        {support === null && !error && <p className="text-sm text-muted">Checking this device…</p>}
        {support && !support.ok && (
          <p role="alert" className="rounded-2xl border border-warn/40 bg-warn/10 p-4 text-sm">
            {support.why} The normal chat still works while you&apos;re online.
          </p>
        )}

        {support?.ok && !active && (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted">
              A small open model runs in this browser on your own graphics chip. It downloads once (from Hugging Face) and stays on this device. It is much weaker than the server model — good for
              simple questions, rewriting and translation.
            </p>
            {DEVICE_MODELS.map((m) => {
              const have = downloaded.includes(m.id);
              const mine = loading?.id === m.id;
              return (
                <div key={m.id} className="rounded-2xl border border-white/10 bg-panel p-4">
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{m.label}</p>
                      <p className="text-xs text-muted">
                        {have ? "✓ Downloaded" : `Download: ${m.download}`} · {m.hint}
                      </p>
                    </div>
                    {have && !loading && (
                      <button type="button" onClick={() => void remove(m)} className="rounded-full p-2 text-muted hover:text-fail" aria-label={`Delete ${m.label} from this device`}>
                        <Trash2 className="size-4" aria-hidden />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void start(m)}
                      disabled={loading !== null || (!have && !online)}
                      className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
                    >
                      {mine ? <Loader2 className="size-4 animate-spin" aria-hidden /> : !have && <Download className="size-4" aria-hidden />}
                      {have ? "Start" : "Download and start"}
                    </button>
                  </div>
                  {mine && (
                    <div className="mt-3" role="status">
                      <progress className="h-2 w-full" max={1} value={loading.progress} aria-label="Model loading" />
                      <p className="mt-1 text-xs break-words text-muted">{loading.text}</p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {messages.map((m, i) =>
          m.role === "user" ? (
            <p key={i} className="max-w-[85%] self-end rounded-2xl bg-primary/20 px-4 py-2 whitespace-pre-wrap">
              {m.content}
            </p>
          ) : (
            <div key={i}>{m.content ? <Markdown text={m.content} /> : <Loader2 className="size-4 animate-spin text-muted" aria-label="Thinking" />}</div>
          ),
        )}

        {hard && (
          <div role="status" className="rounded-2xl border border-white/10 bg-panel p-4 text-sm">
            <p className="whitespace-pre-wrap">“{hard.question}”</p>
            <p className="mt-2 text-muted">{hard.why} — the server model will answer better.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setPendingPrompt(hard.question);
                  window.location.assign("/chat");
                }}
                className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 font-medium text-white"
              >
                <Cloud className="size-4" aria-hidden /> Ask the server
              </button>
              <button type="button" onClick={() => void answer(hard.question)} className="rounded-full px-4 py-2 ring-1 ring-white/15 hover:bg-white/5">
                Answer on this device
              </button>
            </div>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-fail">
            {error}
          </p>
        )}
        <div ref={end} />
      </main>

      {active && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
          className="sticky bottom-0 flex items-end gap-2 bg-bg pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]"
        >
          <textarea
            rows={1}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
            placeholder="Ask the on-device model…"
            aria-label="Message"
            className="input max-h-40 flex-1 resize-none"
          />
          {busy ? (
            <button type="button" onClick={() => void engine.current?.interruptGenerate()} aria-label="Stop" className="rounded-full bg-white/10 p-3">
              <Square className="size-4" aria-hidden />
            </button>
          ) : (
            <button type="submit" disabled={!text.trim()} aria-label="Send" className="rounded-full bg-primary p-3 text-white disabled:opacity-50">
              <ArrowUp className="size-4" aria-hidden />
            </button>
          )}
        </form>
      )}
    </div>
  );
}
