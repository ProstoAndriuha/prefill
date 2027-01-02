import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

for (const id of ["notes", "drive", "docs", "sheets", "books", "code", "tasks", "journal"]) {
  test(id + " prefers current HTML and falls back to its own offline shell", async () => {
    const app = ["tasks", "journal"].includes(id) ? id : "notes";
    const file = id === "books" ? "books-sw.js" : "sw.js";
    const source = await readFile(new URL(`../../prefill-${app}/apps/${app}-web/public/${file}`, import.meta.url), "utf8");
    const url = "https://prefill.here/" + id + "/";
    let handler, offline = false;
    const opened = [];
    const self = {
      location: new URL(url + "sw.js"),
      addEventListener(name, fn) { if (name === "fetch") handler = fn; },
    };
    const caches = { open: async name => {
      opened.push(name);
      return { match: async () => "previous" };
    }};
    const fetch = async (req, options) => {
      if (offline) throw new TypeError("offline");
      assert.equal(options.cache, "no-store");
      return "current";
    };
    vm.runInNewContext(source, { self, location: self.location, URL, caches, fetch, Response, Request });
    function navigate() {
      let result;
      handler({ request: { url, method: "GET", mode: "navigate" }, respondWith(p) { result = p; } });
      return result;
    }
    assert.equal(await navigate(), "current");
    assert.deepEqual(opened, []);
    offline = true;
    assert.equal(await navigate(), "previous");
    assert.ok(opened[0].startsWith("prefill-" + id + "-shell-"));
  });
}
