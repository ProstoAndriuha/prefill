import { execFileSync } from "node:child_process";
import { cpSync, copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

const products = ["notes", "drive", "docs", "sheets", "books", "journal", "tasks", "code"];
const landings = ["notes", "journal", "tasks"];
const env = { ...process.env };
for (const product of landings) {
  const dsn = env[`${product.toUpperCase()}_VITE_SENTRY_DSN`];
  if (dsn !== undefined) env[`VITE_${product.toUpperCase()}_SENTRY_DSN`] = dsn;
}
function build(name, buildEnv = env) {
  execFileSync("pnpm", ["--filter", name, "build"], { stdio: "inherit", env: buildEnv });
}

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist/landing", { recursive: true });
build("@prefill/web");
cpSync("prefill-web/dist", "dist/app", { recursive: true });
const manifest = JSON.parse(readFileSync("dist/app/.vite/manifest.json", "utf8"));
// Include each product's initial screen, its static imports, styles and worker in its offline cache.
// Editors and other optional screens remain lazy and are cached when first opened.
function offlineFiles(product) {
  const files = new Set(), visited = new Set();
  function visit(key) {
    if (!key || visited.has(key)) return;
    const item = manifest[key];
    if (!item) throw Error("Missing build manifest entry " + key);
    visited.add(key);
    for (const file of [item.file, ...(item.css ?? []), ...(item.assets ?? [])]) files.add("/notes/" + file);
    for (const dependency of item.imports ?? []) visit(dependency);
  }
  visit("index.html");
  visit(`src/products/${product}.tsx`);
  if (product === "books") {
    for (const key of Object.keys(manifest)) {
      if (/suite\/books\/(Books|Reader|export)\.tsx?$/.test(key)) visit(key);
      if (/assets\/(crypto\.worker|pdf\.worker)/.test(manifest[key].file)) visit(key);
    }
    for(const icon of ["favicon.svg","apple-touch-icon.png","manifest.webmanifest"])files.add("/books/"+icon);
  }
  if (product === "notes") {
    const shell = Object.keys(manifest).find((key) => key.endsWith("/notes-web/src/screens/Shell.tsx"));
    if (!shell) throw Error("Missing Notes shell");
    visit(shell);
  }
  if (product === "drive" || product === "docs" || product === "sheets") {
    const suite = Object.keys(manifest).find((key) => key.endsWith("/notes-web/src/suite/Suite.tsx"));
    if (suite) visit(suite);
  }
  for (const item of Object.values(manifest)) {
    if (/assets\/(geist|geist-mono|newsreader)-.*\.woff2$/.test(item.file) &&
        (product === "journal" || !item.file.includes("newsreader"))) files.add("/notes/" + item.file);
  }
  return [...files].sort();
}
rmSync("dist/app/.vite", { recursive: true, force: true });
for (const product of products) {
  const source = ["drive", "docs", "sheets", "books", "code"].includes(product) ? "notes" : product;
  cpSync(`prefill-${source}/apps/${source}-web/public`, `dist/app/${product}`, {
    recursive: true,
    filter: (path) => product === "books" || !path.endsWith("/free-books"),
  });
  // Product-specific icons replace the shared Notes public assets.
  cpSync(`prefill-web/product-icons/${product}`, `dist/app/${product}`, { recursive: true });
  if (source !== product) {
    copyFileSync(`dist/app/${product}/manifest-${product}.webmanifest`, `dist/app/${product}/manifest.webmanifest`);
  }
  if (products.includes(product)) {
    const file = `dist/app/${product}/sw.js`;
    const files = offlineFiles(product);
    const version = createHash("sha256").update(JSON.stringify(files)).digest("hex").slice(0, 16);
    const worker = readFileSync(product==="books" ? "dist/app/books/books-sw.js" : file, "utf8").replace(/const VERSION = "v\d+";/, `const VERSION = "${version}";`);
    writeFileSync(file, worker + `
self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(ASSETS);
    await cache.addAll(${JSON.stringify(files)});
    const response = await fetch(BASE, { cache: "reload" });
    if (!response.ok) throw Error("Could not cache the app shell");
    await (await caches.open(SHELL)).put(SHELL_KEY, response);
  })());
});
`);
  }
}
for (const product of landings) {
  const landingEnv = { ...process.env };
  const dsn = landingEnv[`${product.toUpperCase()}_VITE_SENTRY_DSN`];
  if (dsn !== undefined) landingEnv.VITE_SENTRY_DSN = dsn;
  build(`@prefill/${product}-landing-web`, landingEnv);
  cpSync(`prefill-${product}/apps/landing-web/dist`, `dist/landing/${product}`, { recursive: true });
}
