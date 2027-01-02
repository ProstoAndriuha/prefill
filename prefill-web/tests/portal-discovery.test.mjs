import test, { after } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const root = fileURLToPath(new URL("../", import.meta.url));
const server = await createServer({ root, configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", esbuild: { jsx: "automatic" } });
after(() => server.close());
const { visiblePortals, PORTAL_RETRY_MS } = await server.ssrLoadModule("/src/products/code/portalDiscovery.ts");
const { PortalPanel } = await server.ssrLoadModule("/src/products/code/PortalPanel.tsx");

test("discovery excludes infrastructure and preserves application ports", () => {
  const portals = [7681, 3000, 22022, 5173].map(port => ({ port, url: `/preview/${port}`, upstream: null }));
  assert.deepEqual(visiblePortals(portals).map(p => p.port), [3000, 5173]);
  assert.deepEqual(visiblePortals(portals.filter(p => [7681, 22022].includes(p.port))), []);
  assert.ok(PORTAL_RETRY_MS > 0);
});

test("empty portal explains automatic discovery", () => {
  const html = renderToStaticMarkup(createElement(PortalPanel, { threadId: "test", onVisualComment() {} }));
  assert.match(html, /retries automatically/);
  assert.match(html, /Scan Ports/);
});

test("preview health distinguishes HTTP services from raw TCP", async () => {
  const { isRunningPortal } = await server.ssrLoadModule("/src/products/code/portalDiscovery.ts");
  const portal = { port: 3000, url: "/preview", upstream: null };
  assert.equal(isRunningPortal(portal), true);
  assert.equal(isRunningPortal({ ...portal, health: "unknown" }), true);
  assert.equal(isRunningPortal({ ...portal, health: "healthy" }), true);
  assert.equal(isRunningPortal({ ...portal, health: "unhealthy" }), true);
  assert.equal(isRunningPortal({ ...portal, health: "unreachable" }), false);
});

test("preview paths and annotation context are constrained", async () => {
  const { safePortalPath, contextText } = await server.ssrLoadModule("/src/products/code/portalDiscovery.ts");
  assert.equal(safePortalPath("/settings?tab=one#heading"), "/settings?tab=one#heading");
  for (const path of ["https://example.com", "//example.com", "/\\example.com", "/\nfoo"]) assert.equal(safePortalPath(path), null);
  assert.equal(contextText("a\n`b`", 20), "a  b");
  assert.equal(contextText("abcdef", 3), "abc");
});

test("injected portal bridge is valid JavaScript", async () => {
  const { readFile } = await import("node:fs/promises");
  const { Script } = await import("node:vm");
  const source = await readFile(new URL("../../prefill-code/apps/code-api/src/portal_bridge.js", import.meta.url), "utf8");
  assert.doesNotThrow(() => new Script(source.replace(/^<script>/, "").replace(/<\/script>\s*$/, "")));
});

test("preview context redacts credentials and validates source paths", async () => {
  const { sanitizePreviewText, safeSourcePath } = await server.ssrLoadModule("/src/products/code/portalDiscovery.ts");
  const message = sanitizePreviewText("Authorization: Bearer abc123 token=private https://example.test/api?key=private");
  assert.doesNotMatch(message, /abc123|private|Bearer abc123/);
  assert.equal(safeSourcePath("src/App.tsx"), "src/App.tsx");
  for (const path of ["../secret.ts", "/etc/passwd", "src/../secret.ts", "https://host/file.ts"]) assert.equal(safeSourcePath(path), null);
});
