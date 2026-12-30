import { createReadStream, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const productPublic = (product: string) => fileURLToPath(new URL(
  `../prefill-${["drive", "docs", "sheets", "books", "code"].includes(product) ? "notes" : product}/apps/${["drive", "docs", "sheets", "books", "code"].includes(product) ? "notes" : product}-web/public/`,
  import.meta.url,
));

const publicFiles = new Set(["favicon.svg", "apple-touch-icon.png", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "manifest.webmanifest", "manifest-drive.webmanifest", "manifest-docs.webmanifest", "manifest-sheets.webmanifest", "manifest-books.webmanifest", "sw.js", "robots.txt", "sitemap.xml", "llms.txt", "ironcalc-notices.txt"]);
const types: Record<string, string> = {
  svg: "image/svg+xml", png: "image/png", webmanifest: "application/manifest+json", js: "text/javascript", txt: "text/plain", xml: "application/xml",
};

const productPaths: Plugin = {
  name: "prefill-product-paths",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const url = new URL(req.url ?? "/", "http://localhost");
      if (/^\/(login|signup|recover)\/?$/.test(url.pathname)) {
        req.url = "/notes/" + url.search;
        return next();
      }
      if (url.pathname === "/code") {
        res.writeHead(302, { Location: "/code/" + url.search });
        res.end();
        return;
      }
      const match = url.pathname.match(/^\/(notes|drive|docs|sheets|books|journal|tasks|code)\/(.*)$/);
      if (!match) return next();
      const [, product, file] = match;
      if (file.startsWith("api/") || (product === "code" && /^(portal|llm)\//.test(file))) {
        req.headers["x-prefill-app"] = product;
        return next();
      }
      if (["favicon.svg", "apple-touch-icon.png", "icon-192.png", "icon-512.png", "icon-maskable-512.png"].includes(file)) {
        const path = fileURLToPath(new URL(`./product-icons/${product}/${file}`, import.meta.url));
        if (!existsSync(path)) return next();
        res.setHeader("Content-Type", types[file.split(".").pop() ?? ""] ?? "application/octet-stream");
        createReadStream(path).pipe(res);
        return;
      }
      if (publicFiles.has(file)) {
        const actual = file === "manifest.webmanifest" && ["drive", "docs", "sheets", "books", "code"].includes(product)
          ? `manifest-${product}.webmanifest` : file;
        const path = productPublic(product) + actual;
        if (!existsSync(path)) return next();
        res.setHeader("Content-Type", types[actual.split(".").pop() ?? ""] ?? "application/octet-stream");
        createReadStream(path).pipe(res);
        return;
      }
      // Vite serves the shared HTML under its base, while the browser keeps the product URL.
      if (product !== "notes" && !file.startsWith("@") && !file.startsWith("assets/")) {
        req.url = `/notes/${file}${url.search}`;
      }
      next();
    });
  },
};

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "");
  const upstream = env.PREFILL_DEV_URL || "http://127.0.0.1:8090";
  const proxy = (service: string) => ({
    target: upstream,
    rewrite: (path: string) => path.replace(/^\/[^/]+/, "/" + service),
  });
  return {
    // The existing edge serves /notes/assets/* for every product.
    base: "/notes/",
    publicDir: false,
    plugins: [productPaths, react(), tailwindcss()],
    resolve: { dedupe: ["react", "react-dom"], alias: [{ find: /^@ironcalc\/wasm$/, replacement: "@ironcalc/wasm-xlsx" }] },
    optimizeDeps: { exclude: ["@ironcalc/wasm-xlsx"], include: ["@ironcalc/workbook"] },
    worker: { format: "es" },
    build: { manifest: true },
    server: {
      port: 5181,
      proxy: {
        "^/(notes|drive|docs|sheets|books|journal|tasks|code)/api/(auth|account|billing)": proxy("accounts"),
        "^/code/(api|portal|llm)/": { target: upstream, ws: true },
        "/notes/api": proxy("notes"),
        "^/(drive|docs|sheets|books)/api/": proxy("drive"),
        "/journal/api": proxy("journal"),
        "/tasks/api": proxy("tasks"),
      },
    },
  };
});
