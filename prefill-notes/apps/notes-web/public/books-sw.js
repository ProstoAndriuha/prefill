// Only the public shell and its exact build dependencies belong in Cache Storage.
// Book bytes and the offline catalog use the encrypted IndexedDB store.
const BASE = "/books/";
const VERSION = "v1";
const ASSETS = "prefill-books-assets-" + VERSION;
const SHELL = "prefill-books-shell-" + VERSION;
const SHELL_KEY = BASE + "__shell";
self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys())
        if (name.startsWith("prefill-books-") && name !== ASSETS && name !== SHELL) await caches.delete(name);
      await self.clients.claim();
    })(),
  ),
);
self.addEventListener("fetch", (event) => {
  const request = event.request,
    url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin) return;
  if (
    url.pathname.startsWith("/books/assets/") ||
    ["/books/favicon.svg", "/books/apple-touch-icon.png", "/books/manifest.webmanifest"].includes(url.pathname)
  ) {
    const path = url.pathname.replace("/books/assets/", "/notes/assets/");
    event.respondWith(caches.open(ASSETS).then(async (cache) => (await cache.match(path)) || fetch(path)));
  } else if (url.pathname.startsWith("/notes/assets/")) {
    event.respondWith(caches.open(ASSETS).then(async (cache) => (await cache.match(request)) || fetch(request)));
  } else if (request.mode === "navigate" && /^\/books\/(?:read\/[^/]+\/[^/]+|login|signup|recover)?$/.test(url.pathname)) {
    event.respondWith(
      fetch(request, { cache: "no-store" }).catch(() => caches.open(SHELL).then(async (cache) => (await cache.match(SHELL_KEY)) || Response.error())),
    );
  }
});
