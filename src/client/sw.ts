/// <reference lib="WebWorker" />
import "./rest-worker";
import { precacheAndRoute, cleanupOutdatedCaches, matchPrecache } from "workbox-precaching";

declare const self: ServiceWorkerGlobalScope;

// Injected by vite-plugin-pwa — the typed precache manifest.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
precacheAndRoute((self as any).__WB_MANIFEST);
cleanupOutdatedCaches();

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
});

// Workbox stores index.html under a revisioned key, including on offline restarts.
self.addEventListener("fetch", (event) => {
  // Let the browser follow the OAuth redirect, including its Set-Cookie header.
  // Never serve the cached SPA at a URL containing an authorization code.
  if (new URL(event.request.url).pathname === "/api/v1/google-health/callback") return;
  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request)
        .then((r) => (r.ok ? r : matchPrecache("/index.html").then((c) => c ?? r)))
        .catch(() => matchPrecache("/index.html").then((r) => r ?? Response.error())),
    );
  }
});

// Background Sync — when the browser fires a sync event, tell all open clients
// to flush their pending write queue (they own the IndexedDB, not the SW).
self.addEventListener("sync", (event) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const syncEvent = event as any as { tag: string; waitUntil: (p: Promise<void>) => void };
  if (syncEvent.tag === "forge-flush") {
    syncEvent.waitUntil(notifyClientsToFlush());
  }
});

async function notifyClientsToFlush(): Promise<void> {
  const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: false });
  for (const client of clients) {
    client.postMessage({ type: "forge-flush" });
  }
}
