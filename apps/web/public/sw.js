/*
 * Sahu AI service worker (build prompt §4.8).
 *
 * - Caches the app shell: hashed Next.js assets, icons, fonts, offline page.
 * - NEVER caches /api/* (chats, auth, streaming) or HTML pages. Pages contain
 *   private chat content, so navigations are network-only, with offline.html
 *   as the fallback when there is no connection. The one exception is /offline
 *   (on-device chat): it has no user data, and that page saves itself to APP_CACHE.
 * - Versioned cache; old versions are deleted on activate.
 *
 * Bump VERSION when this file or offline.html changes.
 */
const VERSION = "sahu-shell-v3";
/** Written by components/offline/offline-chat.tsx; model weights live in web-llm's own "webllm/*" caches. */
const APP_CACHE = "sahu-offline-app";
const PRECACHE = ["/offline.html", "/icons/icon-192.png", "/icons/icon-512.png", "/icons/apple-touch-icon.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("sahu-shell-") && k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

/** Immutable, content-hashed or static files: safe to serve cache-first. */
function isStaticAsset(url) {
  return (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    /\.(?:woff2?|png|svg|ico|webp)$/.test(url.pathname)
  );
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // we never touch other origins
  if (url.pathname.startsWith("/api/")) return; // private + live: always network

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => {
        const own = url.pathname === "/offline" ? await caches.match("/offline", { cacheName: APP_CACHE }) : undefined;
        return own || (await caches.match("/offline.html")) || Response.error();
      }),
    );
    return;
  }

  if (isStaticAsset(url)) {
    event.respondWith(
      caches.match(request).then(
        (hit) =>
          hit ||
          fetch(request).then((res) => {
            if (res.ok && res.type === "basic") {
              const copy = res.clone();
              caches.open(VERSION).then((cache) => cache.put(request, copy));
            }
            return res;
          }),
      ),
    );
  }
});

/*
 * Web Push (Phase 13): "📚 Research ready" and other notifications. The payload is only
 * { title, body, url }; clicking opens (or focuses) that page of the app.
 */
self.addEventListener("push", (event) => {
  let data = { title: "Sahu AI", body: "", url: "/" };
  try {
    data = { ...data, ...(event.data ? event.data.json() : {}) };
  } catch {
    /* not JSON: show the defaults */
  }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      data: { url: typeof data.url === "string" && data.url.startsWith("/") ? data.url : "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      for (const w of wins) {
        if (w.url === url && "focus" in w) return w.focus();
      }
      return self.clients.openWindow(url);
    }),
  );
});
