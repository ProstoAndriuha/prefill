// Run with PLAYWRIGHT_MODULE pointing to the local Playwright installation.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const path = require("node:path");

(async () => {
  const { createServer } = await import("vite");
  const server = await createServer({
    root: path.resolve(__dirname, ".."), configFile: false,
    server: {host:"127.0.0.1", port:0}, esbuild:{jsx:"automatic"},
    plugins: [{name:"motion-test", configureServer(server) {
      server.middlewares.use("/test-motion", async (_, res) => {
        res.setHeader("Content-Type", "text/html");
        res.end(await server.transformIndexHtml("/motion.html", `<body><div id="app"></div><script type="module">
          import React from "react";
          import {createRoot} from "react-dom/client";
          import {ToolActivity} from "/src/products/code/ResponseView.tsx";
          import {MotionSetting} from "/src/shared/MotionSetting.tsx";
          import {burstAt} from "/src/shared/celebrate.ts";
          createRoot(document.getElementById("app")).render(React.createElement(MotionSetting));
          const activity = createRoot(document.body.appendChild(document.createElement("div")));
          window.tool = (status, body) => activity.render(React.createElement(ToolActivity, {
            items:[{id:"step", title:"shell", status, body}], live:true
          }));
          window.burst = () => burstAt(50,50);
        </script>`));
      });
    }}],
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
    const context = await browser.newContext({reducedMotion:"reduce"});
    const pages = await Promise.all([context.newPage(), context.newPage()]);
    const [a,b] = pages;
    for (const page of pages) {
      page.on("pageerror", e => console.error(e));
      await page.goto(server.resolvedUrls.local[0]+"test-motion");
      await page.waitForSelector("select", {timeout:6000});
    }
    const mode = (page, value) => page.waitForSelector("html[data-motion='"+value+"']", {timeout:3000});
    await mode(a,"reduced");
    await a.emulateMedia({reducedMotion:"no-preference"});
    await mode(a,"full");
    await a.selectOption("select","subtle");
    await mode(b,"subtle");
    await b.reload();
    await mode(b,"subtle");
    const particles = () => b.evaluate(() => { window.burst(); return document.querySelectorAll("body > div > i").length; });
    assert.equal(await particles(),0);
    await a.selectOption("select","full");
    await mode(b,"full");
    assert.ok(await particles()>0);
    await b.waitForSelector("body > div > i", {state:"detached",timeout:2500});
    const run = async (status, body = "") => {
      await b.evaluate(([status, body]) => window.tool(status, body), [status, body]);
      await b.waitForSelector(".response-tool-" + status, {timeout:2500});
    };
    await run("ok","8 passed");
    assert.equal(await b.locator(".prefill-particles").count(),0);
    await run("running");
    await run("ok","8 passed, 1 failed");
    await b.waitForSelector("[data-completed]");
    assert.equal(await b.locator(".prefill-particles").count(),0);
    await run("running");
    await run("ok","8 passed, 0 failed");
    await b.waitForSelector(".prefill-particles i",{timeout:2500});
    await a.selectOption("select","system");
    await mode(b,"reduced");
    await b.waitForSelector(".prefill-particles",{state:"detached",timeout:2500});
    assert.equal(await particles(),0);
    console.log("Motion preference, system changes, cross-tab sync and particles passed");
  } finally {
    await browser?.close();
    await server.close();
  }
})().catch(error => { console.error(error); process.exitCode=1; });
