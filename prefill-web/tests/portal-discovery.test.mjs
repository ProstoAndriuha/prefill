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
