// prefill Notes service worker: makes the app installable and lets it open without a network.
// It only ever stores the app's own code (hashed /assets/*, icons) and the last app shell.
// Notes are never cached here: they come from /api, encrypted, and this worker never touches /api.
// The landing page shares this host, so anything that isn't the app is left to the network.
const BASE = new URL("./", self.location.href).pathname; // e.g. "/notes/" — set from where this worker lives
const VERSION = "v1";
// Each scope precaches different files and must only retire its own versions.
const CACHE_PREFIX = "prefill-" + BASE.split("/")[1] + "-";
const ASSETS = `${CACHE_PREFIX}assets-${VERSION}`;
const SHELL = `${CACHE_PREFIX}shell-${VERSION}`;
const SHELL_KEY = BASE + "__app-shell";
const STATIC = ["manifest.webmanifest", "favicon.svg", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png"].map((f) => BASE + f);

self.addEventListener("install", (e) => {
  // Refresh install icons without evicting the offline app shell and its bundles.
  const files = STATIC.map((url) => new Request(url, { cache: "reload" }));
  e.waitUntil(caches.open(ASSETS).then((c) => c.addAll(files)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== ASSETS && k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // Portals are live, authenticated dev servers. Let the browser fetch every
  // request directly, including iframe navigations and their subresources.
  if (url.origin === location.origin && url.pathname.startsWith("/code/portal/")) return;
  const sharedAsset = url.pathname.startsWith("/notes/assets/");
  if (url.origin !== location.origin || (!url.pathname.startsWith(BASE) && !sharedAsset)) return;
  if (url.pathname.startsWith(BASE + "api/") || url.pathname.startsWith(BASE + "bugs/")) return;

  // A cached shell pins the entire tab to an older set of JS and CSS.
  // Keep the install-time shell paired with its precached assets for offline use.
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req, { cache: "no-store" }).catch(async () => {
        const cache = await caches.open(SHELL);
        return (await cache.match(SHELL_KEY)) || Response.error();
      }),
    );
    return;
  }

  // Hashed build files never change: cache first. Icons and the manifest: cache, refresh behind.
  const hashed = sharedAsset || url.pathname.startsWith(BASE + "assets/");
  if (!hashed && !STATIC.includes(url.pathname)) return;
  e.respondWith(
    caches.open(ASSETS).then(async (c) => {
      const hit = await c.match(req);
      const fresh = fetch(req).then((res) => {
        if (res.ok) c.put(req, res.clone());
        return res;
      });
      if (hit) {
        if (!hashed) e.waitUntil(fresh.catch(() => {}));
        return hit;
      }
      return fresh;
    }),
  );
});
