import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// One build serves four paths. Only rewrite the shell in development. The
// browser keeps its original pathname and each API receives its own prefix.
const suite: Plugin = {
  name: "prefill-suite-paths",
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      req.url = req.url?.replace(/^\/(drive|docs|sheets|books)(?:\/(?!api\/)|$)/, "/notes/");
      next();
    });
  },
};
const to = (port: number) => ({
  target: "http://127.0.0.1:" + port,
  rewrite: (path: string) => path.replace(/^\/[^/]+/, ""),
});
export default defineConfig({
  base: "/notes/",
  // Share the XLSX-capable runtime with IronCalc's React editor.
  resolve: { alias: [{ find: /^@ironcalc\/wasm$/, replacement: "@ironcalc/wasm-xlsx" }] },
  optimizeDeps: { exclude: ["@ironcalc/wasm-xlsx"], include: ["@ironcalc/workbook"] },
  plugins: [suite, react(), tailwindcss()],
  worker: { format: "es" },
  server: {
    port: 5181,
    proxy: {
      "^/(notes|docs|sheets|books|drive)/api/(auth|account|billing)": to(8090),
      "/notes/api": to(8080),
      "^/(drive|docs|sheets|books)/api/": to(8084),
      "/journal/": "http://localhost:5182",
      "/tasks/": "http://localhost:5183",
    },
  },
});
