// Run with PLAYWRIGHT_MODULE pointing at the installed Playwright package.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");

(async () => {
  const { createServer } = await import("vite");
  const bridge = readFileSync(
    path.join(__dirname, "../../prefill-code/apps/code-api/src/portal_bridge.js"),
    "utf8",
  );
  const root = path.resolve(__dirname, "..");
  const server = await createServer({
    root,
    configFile: false,
    cacheDir: "node_modules/.vite-workspace-test",
    optimizeDeps: {
      include: [
        "react",
        "react-dom/client",
        "@xterm/xterm",
        "@xterm/addon-fit",
        "@xterm/addon-search",
        "@xterm/addon-web-links",
        "@codemirror/language-data",
        "@codemirror/commands",
        "@codemirror/theme-one-dark",
        "@codemirror/view",
        "@codemirror/state",
        "@codemirror/language",
      ],
    },
    server: { host: "127.0.0.1", port: 0, hmr: false },
    plugins: [
      {
        name: "workspace-fixture",
        configureServer(vite) {
          vite.middlewares.use((req, res, next) => {
            if (req.url === "/") {
              res.setHeader("Content-Type", "text/html");
              res.end('<div id="root"></div><script type="module" src="/fixture.jsx"></script>');
            } else if (req.url === "/code/portal/test/5173/") {
              res.setHeader("Content-Type", "text/html");
              res.end(
                '<button>Example app</button><button data-source-file="src/App.tsx" data-source-line="42">Second item</button>' +
                  bridge,
              );
            } else next();
          });
        },
        resolveId(id) {
          if (id === "/fixture.jsx") return id;
        },
        load(id) {
          if (id !== "/fixture.jsx") return;
          return `
        import React from "react";
        import { createRoot } from "react-dom/client";
        import { Workspace } from "/src/products/code/Workspace.tsx";
        import "/src/products/code/code.css";
        document.documentElement.dataset.theme="dark";
        document.body.style="margin:0;font:13px system-ui;--color-paper:#181818;--color-ink:#eee;--color-muted:#aaa;--color-hair:#303030";
        const noop=()=>{};
        const discovery={portals:[],refresh:noop,scripts:[],loading:false,error:null};
        function App(){
          const [expanded,toggle]=React.useState(false);
          return <section className="code-diff-pane code-shell is-inspector-open" style={{height:"100vh",display:"flex",padding:0}}>
            <Workspace threadId="test" visible running expanded={expanded} onExpand={()=>toggle(!expanded)}
              discovery={discovery} onSend={noop} onAsk={noop} onClose={noop} onSaved={noop}
              review="Changes list" checks="Check results" findings="Open issues" count={2}/>
          </section>
        }
        createRoot(document.getElementById("root")).render(<App/>);
        window.live=()=>discovery.portals.push({port:5173,url:"/code/portal/test/5173/",health:"healthy"});
      `;
        },
      },
    ],
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN });
    const page = await browser.newPage({ viewport: { width: 880, height: 960 } });
    const errors = [],
      calls = [];
    page.on("pageerror", (e) => {
      errors.push(e.message);
      console.error(e.message);
    });

    page.setDefaultTimeout(8000);
    await page.route("**/code/api/threads/test/*", (route) => {
      const body = route.request().postDataJSON();
      calls.push(body);
      const json =
        body.action === "list"
          ? [{ path: "main.ts", directory: false }]
          : body.action === "read" && body.path
            ? { content: "let x=1;" }
            : body.action === "read"
              ? { cursor: 1, data: body.cursor ? "" : "aGVsbG8=", closed: false }
              : { ok: true };
      return route.fulfill({ json });
    });
    await page.goto(server.resolvedUrls.local[0]);
    const button = (name) => page.getByRole("button", { name, exact: true });
    const tab = (name) => page.getByRole("tab", { name, exact: true });
    await button("Terminal").waitFor();
    await page.screenshot({ path: "/tmp/ws-launcher.png" });
    await page.setViewportSize({ width: 360, height: 720 });
    await page.screenshot({ path: "/tmp/ws-narrow.png" });
    await page.evaluate(() => (document.documentElement.dataset.theme = "paper"));
    await page.waitForTimeout(350);
    await page.screenshot({ path: "/tmp/ws-paper.png" });
    await page.evaluate(() => (document.documentElement.dataset.theme = "dark"));
    await button("Review").click();
    await button("Findings 2").click();
    await page.getByText("Open issues").waitFor();
    await button("Checks").click();
    await page.getByText("Check results").waitFor();
    await button("New tab").click();
    await page.getByRole("textbox").fill("main");
    await button("main.ts").click();
    await page.locator(".cm-content").waitFor();
    await page.locator(".cm-content").press("End");
    await page.keyboard.type("42");
    await tab("Review").click();
    await page.getByRole("tab", { name: /main.ts/ }).click();
    await page.screenshot({ path: "/tmp/ws-editor.png" });
    await button("Save").click();
    await page.waitForFunction(
      () => document.querySelector(".ws-tab[data-active=true] span")?.textContent === "main.ts",
    );
    assert(calls.some((c) => c.action === "save" && c.content === "let x=1;42"));
    await page.setViewportSize({ width: 680, height: 800 });
    await page.evaluate(() => window.live());
    await button("New tab").click();
    await page.locator(".ws-result").first().click();
    await page.locator(".ws iframe").waitFor();
    await button("Browser options").click();
    await button("Open terminal").click();

    await page.locator(".ws-dock .xterm").waitFor();
    await page
      .locator(".ws-dock .terminal-status")
      .filter({ hasText: /^Terminal$/ })
      .waitFor();
    await page.screenshot({ path: "/tmp/ws-browser.png" });
    const initial = calls.find((c) => c.action === "open");
    assert(initial);
    await page.locator(".ws-dock .xterm-helper-textarea").focus();
    const sent = page.waitForRequest(
      (r) => r.url().endsWith("/terminal") && r.postDataJSON()?.action === "write",
    );
    await page.keyboard.press("a");
    assert.equal((await sent).postDataJSON().data, "YQ==");
    await tab("Terminal").click();
    await button("New terminal").click();
    await page
      .locator(".ws-body:not([hidden]) .terminal-status")
      .filter({ hasText: /^Terminal$/ })
      .waitFor();
    assert.equal(new Set(calls.filter((c) => c.action === "open").map((c) => c.session_id)).size, 2);
    const closed = page.waitForRequest(
      (r) => r.url().endsWith("/terminal") && r.postDataJSON()?.action === "close",
    );
    await button("Close Terminal 2").click();
    await closed;
    await tab("Review").click();
    await page.getByText("Check results").waitFor();
    assert(calls.some((c) => c.action === "close" && c.session_id !== initial.session_id));
    await page.reload();
    await tab("Review").waitFor();
    await tab("main.ts").waitFor();
    await button("New tab").click();
    await page.locator(".ws-search input").fill(">file");
    await page.keyboard.press("Enter");
    await page.getByRole("textbox", { name: "Search workspace files" }).waitFor();
    await page.locator(".code-file-entry:visible").first().click();
    await page.locator(".cm-content").waitFor();
    assert.equal(await tab("main.ts").count(), 1);
    assert.deepEqual(errors, []);
    console.log("Workspace smoke passed");
  } finally {
    await browser?.close();
    await server.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
