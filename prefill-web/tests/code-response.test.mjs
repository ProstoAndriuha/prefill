import test, { after } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";

const root = fileURLToPath(new URL("../", import.meta.url));
const server = await createServer({ root, configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", esbuild: { jsx: "automatic" } });
after(() => server.close());
const { MarkdownView } = await server.ssrLoadModule("/src/products/code/MarkdownView.tsx");
const { ResponseCard, ToolActivity, StatusCard } = await server.ssrLoadModule("/src/products/code/ResponseView.tsx");
const { safeHref, isUnifiedDiff } = await server.ssrLoadModule("/src/products/code/ResponsePrimitives.tsx");
const render = (component, props) => renderToStaticMarkup(createElement(component, props));

test("renders structured markdown and unfinished streaming code", () => {
  const html = render(MarkdownView, { text: "# Summary\n\n- [x] Done\n- Next\n\n| Name | Value |\n| --- | --- |\n| a | b |\n\n```ts\nconst x = 1;" });
  assert.match(html, /<h2><span>Summary<\/span><\/h2>/);
  assert.match(html, /type="checkbox"/);
  assert.match(html, /<table>/);
  assert.match(html, /const x = 1;/);
  assert.match(html, /Copy/);
});

test("never executes HTML, loads remote images or renders unsafe links", () => {
  const html = render(MarkdownView, { text: '<script>alert(1)</script>\n\n[bad](javascript:alert%281%29) ![tracking](https://example.com/pixel) [good](https://example.com)' });
  assert.doesNotMatch(html, /<script|<img|href="javascript:/);
  assert.match(html, /href="https:\/\/example.com"/);
  assert.equal(safeHref("//example.com"), undefined);
  assert.equal(safeHref("https:\\example.com"), undefined);
  assert.equal(safeHref("data:text/html,test"), undefined);
  assert.equal(safeHref("#section"), "#section");
});

test("renders diff output and status with accessible controls", () => {
  const diff = "diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-old\n+new";
  assert.equal(isUnifiedDiff(diff), true);
  const tool = render(ToolActivity, { items: [{ id: "1", title: "edit", body: diff, status: "running" }], live: true });
  assert.match(tool, /response-tool-running/);
  assert.match(tool, /Editing files/);
  assert.match(tool, /aria-expanded="false"/);
  const failed = render(ToolActivity, { items: [{ id: "2", title: "edit", body: diff, status: "error" }], live: false });
  assert.match(failed, /aria-expanded="true"/);
  assert.match(failed, /Failed/);
  assert.match(failed, /response-diff-add|dv-add/);
  assert.match(failed, /Copy output/);
  assert.match(render(StatusCard, { title: "Error", body: "Failed" }), /role="alert"/);
  assert.match(render(ResponseCard, { text: "hello" }), /Copy response/);
  assert.doesNotMatch(render(ResponseCard, { text: "hello", streaming: true }), /Copy response/);
});

test("review diff lines provide a single tab stop and labeled comment actions", async () => {
  const { ReviewPanel } = await server.ssrLoadModule("/src/products/code/ReviewPanel.tsx");
  const diff = { base: "main", files: [], diff: "diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-old\n+new" };
  const html = render(ReviewPanel, { diff, onRefresh() {}, onSendReview() {} });
  assert.match(html, /Copy diff/);
  assert.match(html, /aria-label="Diff line 1:/);
  assert.equal((html.match(/tabindex="0"/g) ?? []).length, 1);
  assert.match(html, /tabindex="-1"/);
});
