"use client";

import { Bell, BellOff } from "lucide-react";
import { useEffect, useState } from "react";
import { apiFetch, errorMessage } from "@/components/chat/api-fetch";

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

type State = "unsupported" | "off" | "on" | "denied" | "busy";

/**
 * "🔔 Notify me on this device" (Web Push, build prompt §14.3). Needs https (or localhost)
 * and the service worker, so it hides itself where push can't work.
 */
export function PushToggle({ onError }: { onError?: (msg: string) => void }) {
  const [state, setState] = useState<State>("busy");

  useEffect(() => {
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return setState("unsupported");
    if (Notification.permission === "denied") return setState("denied");
    void navigator.serviceWorker.getRegistration().then(async (reg) => {
      if (!reg) return setState("unsupported"); // dev mode: no service worker
      setState((await reg.pushManager.getSubscription()) ? "on" : "off");
    });
  }, []);

  const enable = async () => {
    setState("busy");
    try {
      if ((await Notification.requestPermission()) !== "granted") return setState("denied");
      const reg = await navigator.serviceWorker.ready;
      const keyRes = await apiFetch("/api/push");
      if (!keyRes.ok) throw new Error(await errorMessage(keyRes));
      const { publicKey } = (await keyRes.json()) as { publicKey: string };
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) });
      const res = await apiFetch("/api/push", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(sub.toJSON()),
      });
      if (!res.ok) throw new Error(await errorMessage(res));
      setState("on");
    } catch (err) {
      setState("off");
      onError?.(err instanceof Error ? err.message : "Couldn't turn on notifications");
    }
  };

  const disable = async () => {
    setState("busy");
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await apiFetch("/api/push", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => undefined);
      await sub.unsubscribe().catch(() => undefined);
    }
    setState("off");
  };

  if (state === "unsupported") return null;
  if (state === "denied") {
    return <span className="text-xs text-muted">Notifications are blocked for this site in your browser settings.</span>;
  }
  const on = state === "on";
  return (
    <button
      type="button"
      disabled={state === "busy"}
      onClick={() => void (on ? disable() : enable())}
      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm ring-1 disabled:opacity-50 ${on ? "bg-ok/15 text-ok ring-ok/50" : "text-muted ring-white/15 hover:text-ink"}`}
    >
      {on ? <Bell className="size-4" aria-hidden /> : <BellOff className="size-4" aria-hidden />}
      {on ? "Notifications on (this device)" : "Notify me on this device"}
    </button>
  );
}
