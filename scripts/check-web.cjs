// Run after pnpm build. Set PLAYWRIGHT_MODULE and CHROMIUM_BIN if needed.
const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { readFile } = require("node:fs/promises");
const { join } = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

const products = ["notes", "drive", "docs", "sheets", "books", "journal", "tasks"];
const mime = {
  html: "text/html", js: "text/javascript", mjs: "text/javascript", css: "text/css",
  svg: "image/svg+xml", png: "image/png", wasm: "application/wasm",
  webmanifest: "application/manifest+json", woff2: "font/woff2",
};
const root = join(__dirname, "..", "dist", "app");
const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, "http://localhost");
  const [, product, ...tail] = pathname.split("/");
  if (!products.includes(product) || tail.includes("..")) {
    res.writeHead(404).end();
    return;
  }
  if (tail[0] === "api") {
    res.writeHead(401, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "unauthorized" }));
    return;
  }
  const file = product === "notes" && tail[0] === "assets"
    ? tail.join("/")
    : tail.at(-1)?.includes(".") ? [product, ...tail].join("/") : "index.html";
  try {
    const bytes = await readFile(join(root, file));
    res.writeHead(200, { "Content-Type": mime[file.split(".").at(-1)] || "application/octet-stream" }).end(bytes);
  } catch {
    res.writeHead(404).end();
  }
});

(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = "http://127.0.0.1:" + server.address().port;
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN || undefined });
    for (const product of products) {
      const context = await browser.newContext();
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("response", (response) => {
        if (response.status() >= 400 && !response.url().includes("/api/")) errors.push(response.status() + " " + response.url());
      });
      const name = product[0].toUpperCase() + product.slice(1);
      await page.goto(`${origin}/${product}/login`);
      await page.getByRole("heading", { name: "Sign in to prefill " + name }).waitFor();
      assert.equal(await page.title(), "prefill " + name);
      assert.equal(await page.locator('meta[name="prefill-app"]').getAttribute("content"), product);
      const manifestUrl = await page.locator('link[rel="manifest"]').getAttribute("href");
      const manifest = await (await context.request.get(origin + manifestUrl)).json();
      assert.equal(manifest.scope, `/${product}/`);
      if (["notes", "journal", "tasks", "books"].includes(product)) {
        await page.waitForFunction(async (scope) => {
          const registration = await navigator.serviceWorker.getRegistration(scope);
          return registration?.active?.state === "activated" && !!navigator.serviceWorker.controller;
        }, `/${product}/`, { timeout: 30000 });
        await context.setOffline(true);
        await page.reload();
        await page.locator("main").first().waitFor();
        await context.setOffline(false);
      }
      assert.deepEqual(errors, [], product + " browser errors");
      await context.close();
      console.log(product + " startup, metadata and manifest verified");
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
  server.close();
});
