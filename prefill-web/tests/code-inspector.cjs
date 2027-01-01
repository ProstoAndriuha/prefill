// Run with PLAYWRIGHT_MODULE pointing at the installed Playwright package.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");

(async () => {
  const { createServer } = await import("vite");
  const bridge = readFileSync(path.join(__dirname, "../../prefill-code/apps/code-api/src/portal_bridge.js"), "utf8");
  const root = path.resolve(__dirname, "..");
  const server = await createServer({
    root, configFile: false, server: { host: "127.0.0.1", port: 0, hmr: false },
    plugins: [{ name: "inspector-fixture", configureServer(vite) {
      vite.middlewares.use((req, res, next) => {
        if (req.url === "/") {
          res.setHeader("Content-Type", "text/html");
          res.end('<div id="root"></div><script type="module" src="/fixture.jsx"></script>');
        } else if (req.url === "/code/portal/test/5173/") {
          res.setHeader("Content-Type", "text/html");
          res.end('<button>Example app</button><button data-source-file="src/App.tsx" data-source-line="42">Second item</button>' + bridge);
        } else next();
      });
    }, resolveId(id) { if (id === "/fixture.jsx") return id; }, load(id) {
      if (id !== "/fixture.jsx") return;
      return `
        import React from "react";
        import {createRoot} from "react-dom/client";
        import {ReviewPanel} from "/src/products/code/ReviewPanel.tsx";
        import {PortalPanel} from "/src/products/code/PortalPanel.tsx";
        import {useFindings} from "/src/products/code/ReviewFindings.tsx";
        import {reviewPrompt,reviewFingerprint} from "/src/products/code/findings.ts";
        import {codeApi} from "/src/products/code/api.ts";
        import "/src/products/code/code.css";
        codeApi.getPortals=async()=>({portals:[{port:5173,health:"healthy",service_type:"web",url:"/code/portal/test/5173/"}]});
        const diff={base:"main",files:[],diff:"diff --git a/a.ts b/a.ts\\n--- a/a.ts\\n+++ b/a.ts\\n@@ -1 +1 @@\\n-old\\n+new"};
        const items=[{kind:"user",body:reviewPrompt(["Security"],reviewFingerprint(diff.diff))},{kind:"assistant",body:"[High] a.ts:1 — Guard missing input"}];
        const send=async prompt=>{window.sent=prompt;return true};
        function Test(){
          const [history,append]=React.useState(items);
          const respond=async body=>{
            const verification=body.startsWith("Independently verify");
            const id=JSON.parse(body.split("\\n").at(-2))[0].id;
            const answer=verification ? JSON.stringify({verifications:[{id,passed:true,evidence:"Regression test passed"}]}) : "Fixed the guard";
            append(old=>[...old,{kind:"user",body},{kind:"assistant",body:answer}]);
            return true;
          };
          const findings=useFindings("test",history,diff,respond,false,false,()=>{});
          const [tab,select]=React.useState("Changes");
          const [revision,advance]=React.useState("original");
          window.updateDiff=advance;
          return <div className="code-shell" style={{display:"block",width:400}}>
            {["Changes","Findings","Preview"].map(t=><button key={t} onClick={()=>select(t)}>{t}</button>)}
            {tab==="Changes" && <ReviewPanel threadId="test" diff={diff} onRefresh={()=>{}} onSendReview={send} findingCounts={findings.byFile}/>}
            {tab==="Findings" && findings.panel}
            <div hidden={tab!=="Preview"} style={{height:600,display:tab==="Preview"?"flex":"none",flexDirection:"column"}}><PortalPanel threadId="test" revision={revision} visible={tab==="Preview"} onVisualComment={send} onSource={(path,line)=>window.source={path,line}}/></div>
          </div>
        }
        createRoot(document.getElementById("root")).render(<Test/>);
      `;
    }}],
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN });
    const page = await browser.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", error => { errors.push(error.message); console.error(error.message); });
    await page.goto(server.resolvedUrls.local[0]);
    const click = name => page.getByRole("button", { name, exact: true }).click();
    await page.getByLabel("Select hunk").check();
    await page.getByRole("button", {name:/Review selection/}).click();
    assert.match(await page.evaluate(()=>window.sent), /a.ts/);
    await click("Findings");
    await click("Dismiss");
    await page.reload();
    await click("Findings");
    await click("Reopen");
    await click("Fix with agent");
    await click("Resolve");
    await page.getByText(/General · Resolved/).waitFor();
    await click("Preview");
    const app = page.frameLocator("iframe").getByText("Example app");
    await app.waitFor();
    await app.evaluate(el=>el.dataset.kept="true");
    await click("Changes");
    await click("Preview");
    assert.equal(await app.getAttribute("data-kept"), "true");
    await click("Select elements");
    await app.click();
    await page.frameLocator("iframe").getByText("Second item").click();
    await page.locator(".cp-elements span").nth(1).waitFor();
    assert.equal(await page.locator(".cp-elements span").count(), 2);
    await page.locator(".cp-elements span").first().getByRole("button").click();
    await page.getByLabel("Element action").selectOption("source");
    await click("Open source");
    assert.deepEqual(await page.evaluate(()=>window.source), {path:"src/App.tsx",line:42});
    await click("Select elements");
    await app.click();
    await page.locator(".cp-composer textarea").fill("Move this down");
    await page.getByRole("button",{name:/Send to agent/}).click();
    assert.match(await page.evaluate(()=>window.sent), /Move this down/);
    await click("Device and zoom");
    await click("Mobile");
    assert.equal(await app.evaluate(el => el.ownerDocument.defaultView.innerWidth), 390);
    await click("Rotate");
    assert.equal(await app.evaluate(el => el.ownerDocument.defaultView.innerWidth), 844);
    await click("Fit window");
    await click("Developer tools");
    await click("Compare");
    await click("Capture before");
    await page.getByAltText("Before").waitFor();
    await app.evaluate(el=>el.style.background="red");
    await click("Capture after");
    await page.getByText(/% changed/).waitFor();
    const previous = await page.getByAltText("After").getAttribute("src");
    await page.getByLabel("Capture after agent changes").check();
    await app.evaluate(el=>el.style.background="blue");
    await click("Findings");
    await page.evaluate(()=>window.updateDiff(null));
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    await page.evaluate(()=>window.updateDiff("original"));
    await click("Preview");
    await page.waitForTimeout(1400);
    assert.equal(await app.getAttribute("data-kept"), "true", "read-only turns must preserve app state");
    assert.equal(await page.getByAltText("After").getAttribute("src"), previous);
    await page.evaluate(()=>window.updateDiff("changed"));
    await page.waitForFunction(src => document.querySelector('img[alt="After"]')?.src !== src, previous, { timeout: 5000 });
    await page.getByAltText("After").waitFor();
    assert.equal(await app.getAttribute("data-kept"), null, "the comparison must reload static apps");
    assert.deepEqual(errors, []);
    console.log("Inspector smoke passed");
  } finally {
    await browser?.close();
    await server.close();
  }
})().catch(error=>{console.error(error);process.exitCode=1});
