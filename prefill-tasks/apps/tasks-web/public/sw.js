// prefill Tasks service worker: makes the app installable and lets it open without a network.
// It only ever stores the app's own code (hashed /assets/*, icons) and the last app shell.
// Tasks are never cached here: they come from /api, encrypted, and this worker never touches /api.
// Anything that isn't the app is left to the network.
const BASE = new URL("./", self.location.href).pathname; // e.g. "/tasks/" — set from where this worker lives
const VERSION = "v3";
const ASSETS = `prefill-tasks-assets-${VERSION}`;
const SHELL = `prefill-tasks-shell-${VERSION}`;
const SHELL_KEY = BASE + "__app-shell";
// The snooze choices from settings, written by the app. Not versioned, so updates keep it.
const PREFS = "prefill-prefs-tasks";
const PREFS_KEY = "/__prefs";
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
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("prefill-tasks-") && k !== ASSETS && k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const sharedAsset = url.pathname.startsWith("/notes/assets/");
  if (url.origin !== location.origin || (!url.pathname.startsWith(BASE) && !sharedAsset)) return;
  if (url.pathname.startsWith(BASE + "api/") || url.pathname.startsWith(BASE + "bugs/")) return;

  // Page loads: serve the cached app shell immediately (stale-while-revalidate) while
  // refreshing from the network in the background so deploys roll out automatically.
  if (req.mode === "navigate") {
    e.respondWith(
      caches.open(SHELL).then(async (cache) => {
        const hit = await cache.match(SHELL_KEY);
        const fresh = fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            copy.text().then((html) => {
              if (html.includes('name="prefill-app"')) cache.put(SHELL_KEY, new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } }));
            });
          }
          return res;
        });
        if (hit) {
          e.waitUntil(fresh.catch(() => {}));
          return hit;
        }
        return fresh.catch(() => Response.error());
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

// Reminders. The server sends an empty push at a reminder's time: it can't read which task it
// is, so neither can this worker. The app, once open, shows the task itself.
const snoozeLabel = (m) => (m === 1440 ? "Tomorrow" : m % 60 === 0 ? `${m / 60} hour${m === 60 ? "" : "s"}` : `${m} min`);

async function savedPrefs() {
  try {
    const res = await caches.open(PREFS).then((c) => c.match(PREFS_KEY));
    return (res && (await res.json())) || {};
  } catch {
    return {};
  }
}

async function snoozeChoices() {
  const prefs = await savedPrefs();
  const list = Array.isArray(prefs.snooze) ? prefs.snooze : [60, 1440];
  return list.filter((m) => Number.isInteger(m) && m > 0 && m <= 10080).slice(0, 2);
}

/** When a snooze ends: m minutes from now, and "Tomorrow" means tomorrow morning. */
async function snoozeUntil(m) {
  if (m !== 1440) return Date.now() + m * 60_000;
  const prefs = await savedPrefs();
  const [h, min] = /^\d\d:\d\d$/.test(prefs.morning || "") ? prefs.morning.split(":").map(Number) : [9, 0];
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(h, min, 0, 0);
  return d.getTime();
}

// Reminders. The server sends an empty push at a reminder's time: it can't read which task it
// is, so neither can this worker. The app, once open, shows the task itself.
self.addEventListener("push", (e) => {
  e.waitUntil(
    snoozeChoices().then((snooze) =>
      self.registration.showNotification("prefill tasks", {
        body: "A task is due.",
        tag: "prefill-tasks-reminder",
        renotify: true,
        icon: BASE + "icon-192.png",
        badge: BASE + "icon-192.png",
        data: { url: BASE + "today" },
        actions: snooze.map((m) => ({ action: `snooze:${m}`, title: `Snooze: ${snoozeLabel(m)}` })),
      }),
    ),
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  if (e.action && e.action.startsWith("snooze:")) {
    const m = Number(e.action.slice(7));
    // Brings back the reminders that just went out, m minutes from now.
    e.waitUntil(
      snoozeUntil(m)
        .then((until) =>
          fetch(BASE + "api/reminders/snooze", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ until }),
          }),
        )
        .catch(() => {}),
    );
    return;
  }
  const url = (e.notification.data && e.notification.data.url) || BASE + "today";
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (new URL(c.url).origin === location.origin && new URL(c.url).pathname.startsWith(BASE) && "focus" in c) {
          c.navigate(url).catch(() => {});
          return c.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
