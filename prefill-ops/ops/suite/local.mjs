// Run against a dedicated local test DB with built web and API binaries.
import { createServer, request } from "node:http";
import { readFile, mkdtemp, writeFile, rm } from "node:fs/promises";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { apiPort, previewPort, previewOrigin } from "./ports.mjs";
const root = fileURLToPath(new URL("../../../", import.meta.url));
const db = new URL("postgres://postgres@127.0.0.1:55493/prefill_preview");
db.password = (await readFile(root + ".preview/postgres.env", "utf8")).match(/^POSTGRES_PASSWORD=(.+)$/m)[1];
if (!["127.0.0.1", "localhost"].includes(db.hostname)) throw Error("Use a disposable local database");
const port = apiPort;
const modules = ["accounts", "notes", "drive", "journal", "tasks", "code"];
const apps = ["notes", "journal", "tasks", "drive", "docs", "sheets", "books", "code"];
const base = previewOrigin;
const env = {
  DATABASE_URL: db.href,
  AUTH_SECRET: randomBytes(32).toString("hex"),
  INTERNAL_TOKEN: randomBytes(32).toString("hex"),
  REQUIRE_EMAIL_VERIFICATION: "false",
  COOKIE_SECURE: "false",
  APPS: apps.map((a) => a + "=" + base + "/" + a + (modules.includes(a) ? "|http://127.0.0.1:" + port + "/" + a : "")).join(","),
};
if (process.env.TEST_BUCKET === "1") Object.assign(env, (await import("./bucket.mjs")).startBucket());
const dir = await mkdtemp(root + ".preview/services-");
const files = [];
const schemaPrefix = process.env.PREFILL_PREVIEW_SCHEMA_PREFIX || "suiteqa_";
if (!/^[a-z][a-z0-9_]{0,40}$/.test(schemaPrefix)) throw Error("Invalid preview schema prefix");
for (const app of modules) {
  const config = { ...env, ...(app === "accounts" ? { BIND_ADDR: "127.0.0.1:" + port } : {}), APP_ID: app, DATABASE_SCHEMA: schemaPrefix + app };
  const file = dir + "/" + app + ".env";
  await writeFile(file, Object.entries(config).map(([key, value]) => key + "=" + value).join("\n") + "\n", {mode: 0o600});
  files.push(file);
}
const child = spawn(root + "target/debug/prefill-api", files, { cwd: dir, stdio: "inherit", env: {} });
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => child.kill());
child.on("error", (err) => console.error(err.message));
child.on("close", async (code) => {
  await rm(dir, {recursive: true, force: true});
  process.exit(code ?? 1);
});
createServer(async (req, res) => {
  const url = new URL(req.url, base);
  if (url.pathname === "/pricing") {
    res.writeHead(308, { Location: "/pricing/" + url.search });
    return res.end();
  }
  if (["/", "/pricing/", "/pricing/pricing.css", "/pricing/pricing.js", "/app.js", "/app-tour.js", "/app-cinema.js", "/app-explorer.js", "/styles.css", "/styles.base.css", "/styles.sections.css", "/styles.responsive.css", "/favicon.svg"].includes(url.pathname)) {
    const file = url.pathname + (url.pathname.endsWith("/") ? "index.html" : "");
    const type = {html: "text/html", css: "text/css", js: "text/javascript", svg: "image/svg+xml"}[file.split(".").at(-1)];
    try {
      const data = await readFile(root + "prefill-home/public" + file);
      res.writeHead(200, { "Content-Type": type });
      return res.end(data);
    } catch {
      res.writeHead(404);
      return res.end();
    }
  }
  if (/^\/(login|signup|recover)\/?$/.test(url.pathname)) {
    res.writeHead(200, { "Content-Type": "text/html" });
    return res.end(await readFile(root + "dist/app/index.html"));
  }
  const [, app, ...tail] = url.pathname.split("/");
  if (!apps.includes(app)) {
    res.writeHead(404);
    return res.end();
  }
  if (!tail.length) {
    res.writeHead(308, { Location: "/" + app + "/" + url.search });
    return res.end();
  }
  if (tail[0] === "internal" || tail[0] === "bugs") {
    res.writeHead(404);
    return res.end();
  }
  if (tail[0] === "api" || (app === "code" && ["portal", "llm"].includes(tail[0]))) {
    const service = ["auth", "account", "billing"].includes(tail[1]) ? "accounts" : modules.includes(app) ? app : "drive";
    const proxy = request(
      {
        hostname: "127.0.0.1",
        port,
        path: "/" + service + "/" + tail.join("/") + url.search,
        method: req.method,
        headers: { ...req.headers, "x-prefill-app": app },
      },
      (r) => {
        res.writeHead(r.statusCode, r.headers);
        r.pipe(res);
      },
    );
    proxy.on("error", () => {
      res.writeHead(502);
      res.end();
    });
    req.pipe(proxy);
    return;
  }
  const asset = app === "notes" && tail[0] === "assets";
  const file = asset ? tail.join("/") : tail.at(-1).includes(".") ? url.pathname.slice(1) : "index.html";
  const type = {
    html: "text/html",
    js: "text/javascript",
    mjs: "text/javascript",
    wasm: "application/wasm",
    css: "text/css",
    svg: "image/svg+xml",
    woff2: "font/woff2",
    png: "image/png",
    ico: "image/x-icon",
    json: "application/json",
    webp: "image/webp",
    webmanifest: "application/manifest+json",
  }[file.split(".").at(-1)];
  try {
    const data = await readFile(root + "dist/app/" + file);
    res.writeHead(200, { "Content-Type": type || "application/octet-stream" });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end();
  }
}).listen(previewPort, "127.0.0.1", () => console.log(base + "/drive/"));
