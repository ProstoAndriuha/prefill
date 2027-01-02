import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../../prefill-notes/apps/notes-web/public/sw.js", import.meta.url), "utf8");

function worker(offline = false) {
  const listeners = new Map();
  const deleted = [];
  const opened = [];
  const origin = "https://prefill.here";
  const self = {
    location: { href: origin + "/code/sw.js" },
    addEventListener(name, handler) { listeners.set(name, handler); },
    clients: { claim: async () => {} },
  };
  const caches = {
    keys: async () => ["prefill-notes-shell-v1", "prefill-code-shell-old", "prefill-code-shell-v1", "prefill-code-assets-v1"],
    delete: async (key) => { deleted.push(key); },
    open: async (key) => {
      opened.push(key);
      return { match: async () => "cached shell", put: async () => {} };
    },
  };
  vm.runInNewContext(source, { self, caches, URL, Request, Response, location: { origin }, fetch: async () => { if (offline) throw new TypeError("offline"); return new Response("network"); } });
  return { listeners, deleted, opened, origin };
}

test("Code portal navigations and subresources bypass the service worker", () => {
  const { listeners, opened, origin } = worker();
  for (const [path, mode] of [["/code/portal/thread/3000/", "navigate"], ["/code/portal/thread/3000/src/app.js", "cors"]]) {
    let intercepted = false;
    listeners.get("fetch")({
      request: { method: "GET", url: origin + path, mode },
      respondWith() { intercepted = true; },
    });
    assert.equal(intercepted, false);
  }
  assert.deepEqual(opened, []);
});

test("Code uses a fresh shell cache and leaves other products' caches alone", async () => {
  const { listeners, deleted, opened, origin } = worker(true);
  let response;
  listeners.get("fetch")({
    request: { method: "GET", url: origin + "/code/", mode: "navigate" },
    respondWith(promise) { response = promise; },
    waitUntil() {},
  });
  assert.equal(await response, "cached shell");
  assert.deepEqual(opened, ["prefill-code-shell-v1"]);
  let activation;
  listeners.get("activate")({ waitUntil(promise) { activation = promise; } });
  await activation;
  assert.deepEqual(deleted, ["prefill-code-shell-old"]);
});
