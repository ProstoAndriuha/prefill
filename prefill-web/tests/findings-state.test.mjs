import test, { after } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const root = fileURLToPath(new URL("../", import.meta.url));
const server = await createServer({ root, configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", esbuild: { jsx: "automatic" } });
after(() => server.close());
const { useFindings } = await server.ssrLoadModule("/src/products/code/ReviewFindings.tsx");
const { reviewFingerprint, reviewPrompt } = await server.ssrLoadModule("/src/products/code/findings.ts");

const patch = text => `diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1 +1 @@
-old
+${text}
`;
const original = patch("first");
const report = "[High] src/a.ts:1 — Guard null";
function render({ diff = original, fingerprint = reviewFingerprint(original), busy = false, loading = false, legacy = false } = {}) {
  const items = [
    { kind: "user", body: reviewPrompt(["Correctness"], legacy ? undefined : fingerprint) },
    { kind: "assistant", body: report },
  ];
  function Wrapper() {
    const result = useFindings("thread", items, diff === null ? null : { diff, base: null, files: [] }, async () => true, busy, loading, () => {});
    return createElement("div", { "data-anchors": result.keys.length }, result.panel);
  }
  return renderToStaticMarkup(createElement(Wrapper));
}
const button = (html, label) => html.match(new RegExp(`<button[^>]*>${label}</button>`))?.[0];

test("matching review enables actions and inline anchors", () => {
  const html = render();
  assert.match(html, /data-anchors="1"/);
  assert.doesNotMatch(button(html, "Fix with agent"), /disabled/);
  assert.doesNotMatch(button(html, "Explain"), /disabled/);
});

test("changed and legacy reviews cannot act on stale locations", () => {
  for (const options of [{ diff: patch("second") }, { legacy: true }]) {
    const html = render(options);
    assert.match(html, /data-anchors="0"/);
    assert.match(html, /does not match the current diff/);
    assert.match(button(html, "Fix with agent"), /disabled/);
    assert.match(button(html, "Explain"), /disabled/);
  }
});

test("busy and loading states withhold actions and avoid wake guidance", () => {
  for (const options of [{ busy: true, diff: null }, { loading: true, diff: null }]) {
    const html = render(options);
    assert.match(html, /data-anchors="0"/);
    assert.match(button(html, "Fix with agent"), /disabled/);
    assert.doesNotMatch(html, /wake the workspace/i);
  }
});
