import { registerHooks } from "node:module";
import test from "node:test";
import assert from "node:assert/strict";

// Resolve the same sibling module as Vite, once for each simulated tab.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "./base" && context.parentURL?.includes("/theme.ts?")) {
      return next("./base.ts" + new URL(context.parentURL).search, context);
    }
    if (specifier === "../../../../prefill-web/src/product" && context.parentURL?.includes("/notes-web/src/base.ts")) {
      return next(specifier + ".ts", context);
    }
    return next(specifier, context);
  },
});

test("all seven apps agree on legacy settings, live changes, Auto and restored tabs", async () => {
  const saved = new Map([["prefill-journal-theme", "paper"], ["prefill-notes-theme", "nord"]]);
  Object.defineProperty(globalThis, "localStorage", {value: {
    getItem: key => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, value),
  }});
  const system = new EventTarget();
  globalThis.matchMedia = () => system;
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => "" });
  const tabs = [];
  for (const app of ["journal", "drive", "tasks", "notes", "docs", "sheets", "books"]) {
    const project = ["journal", "tasks"].includes(app) ? app : "notes";
    const win = globalThis.window = new EventTarget();
    win.setTimeout = setTimeout;
    win.clearTimeout = clearTimeout;
    globalThis.location = { pathname: "/" + app + "/" };
    const doc = globalThis.document = { querySelector: () => null, documentElement: { dataset: {}, classList: { add() {}, remove() {} } } };
    const theme = await import(`../../../prefill-${project}/apps/${project}-web/src/theme.ts?${app}`);
    theme.applyTheme();
    assert.equal(doc.documentElement.dataset.theme, "nord");
    tabs.push({theme, win, doc});
  }
  for (const [i, source] of tabs.entries()) {
    const id = source.theme.THEMES[i % source.theme.THEMES.length].id;
    globalThis.document = source.doc;
    source.theme.setTheme(id);
    assert.equal(saved.get("prefill-theme"), id);
    for (const tab of tabs) {
      globalThis.document = tab.doc;
      if (tab !== source) tab.win.dispatchEvent(Object.assign(new Event("storage"), {key: "prefill-theme"}));
      assert.equal(tab.theme.getTheme(), id);
      assert.equal(tab.doc.documentElement.dataset.theme, id === "auto" ? "paper" : id);
    }
  }
  saved.set("prefill-theme", "auto");
  system.matches = true;
  tabs.at(-1).win.dispatchEvent(Object.assign(new Event("pageshow"), {persisted: true}));
  assert.equal(document.documentElement.dataset.theme, "dark");
  system.matches = false;
  system.dispatchEvent(new Event("change"));
  assert.equal(document.documentElement.dataset.theme, "paper");
});
