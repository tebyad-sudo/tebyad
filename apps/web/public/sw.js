/* Tebyad service worker (TASK-003, ADR-0009). Hand-written, no build step.
 *
 * Rules:
 *  - /api/* and every non-GET request go straight to the network: private data is never cached here.
 *    (The offline clinical library lives in IndexedDB, written by the page itself.)
 *  - /_next/static/* is immutable (hashed names): cache-first.
 *  - Page navigations: network-first; when offline, the precached /offline page (library + search) is shown.
 *  - Web Push: shows the notification and opens its same-origin URL on click.
 * Bump VERSION to drop old caches.
 */
const VERSION = "v1";
const SHELL = `tebyad-shell-${VERSION}`;
const STATIC = `tebyad-static-${VERSION}`;
const OFFLINE_URL = "/offline";

async function precacheShell() {
  const cache = await caches.open(SHELL);
  const res = await fetch(OFFLINE_URL, { cache: "no-store" });
  if (!res.ok) throw new Error(`offline page ${res.status}`);
  const html = await res.clone().text();
  await cache.put(OFFLINE_URL, res);
  await cache.addAll(["/manifest.webmanifest", "/icon.svg"]).catch(() => undefined);
  // Also cache the JS/CSS the offline page needs, so it boots with no network.
  const assets = [...html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+)"/g)].map((m) => m[1]);
  const statics = await caches.open(STATIC);
  await Promise.all([...new Set(assets)].map((u) => statics.add(u).catch(() => undefined)));
}

self.addEventListener("install", (event) => {
  event.waitUntil(precacheShell().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([SHELL, STATIC]);
      for (const k of await caches.keys()) if (k.startsWith("tebyad-") && !keep.has(k)) await caches.delete(k);
      if (self.registration.navigationPreload) await self.registration.navigationPreload.enable();
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      caches.open(STATIC).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      }),
    );
    return;
  }

  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const preloaded = await event.preloadResponse;
          if (preloaded) return preloaded;
          return await fetch(req);
        } catch {
          const cache = await caches.open(SHELL);
          return (await cache.match(OFFLINE_URL)) ?? new Response("آفلاین هستید", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
        }
      })(),
    );
  }
});

self.addEventListener("push", (event) => {
  let data = { title: "طبیاد", body: "", url: "/" };
  try {
    data = { ...data, ...event.data.json() };
  } catch {
    /* empty or non-JSON payload */
  }
  event.waitUntil(
    self.registration.showNotification(data.title, { body: data.body, icon: "/icon.svg", badge: "/icon.svg", lang: "fa", dir: "rtl", data: { url: data.url } }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/", self.location.origin);
  if (target.origin !== self.location.origin) return;
  event.waitUntil(
    (async () => {
      for (const c of await self.clients.matchAll({ type: "window", includeUncontrolled: true })) {
        if (new URL(c.url).origin === target.origin && "focus" in c) {
          await c.navigate(target.href);
          return c.focus();
        }
      }
      return self.clients.openWindow(target.href);
    })(),
  );
});
