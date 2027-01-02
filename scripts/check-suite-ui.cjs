// Local preview only. Set PLAYWRIGHT_MODULE to a Playwright installation.
// Optional AXE_SCRIPT points to axe.min.js. Run with TEST_BUCKET=1.
const assert = require("node:assert/strict");
const previewPort = Number(process.env.PREFILL_PREVIEW_PORT || 19405);
if (!Number.isInteger(previewPort) || previewPort < 1 || previewPort > 65535) {
  throw Error("PREFILL_PREVIEW_PORT must be a valid local port");
}
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { mkdirSync } = require("node:fs");
if (process.env.TEST_BUCKET !== "1") throw Error("Use the disposable local preview with TEST_BUCKET=1");
const base = "http://127.0.0.1:" + previewPort;
const apps = ["Notes", "Journal", "Tasks", "Drive", "Docs", "Sheets", "Books"];
const widths = [320, 390, 768, 1280];
const out = process.env.UI_SCREENSHOTS;
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN });
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
  page.setDefaultTimeout(15000);
  const errors = [], axe = [], focus = [];
  let railGeometry;
  page.on("pageerror", error => errors.push(error.message));
  const changeTheme = async theme => {
    await page.evaluate(value => {
      localStorage.setItem("prefill-theme", value);
      window.dispatchEvent(new StorageEvent("storage", { key: "prefill-theme", newValue: value }));
    }, theme);
    await page.waitForFunction(value => document.documentElement.dataset.theme === value, theme);
  };
  const checkWidth = async () => {
    const size = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      content: document.documentElement.scrollWidth,
    }));
    assert.ok(size.content <= size.viewport + 1, `Page overflow: ${JSON.stringify(size)}`);
  };
  try {
    await page.goto(base + "/drive/signup");
    await page.fill("[name=email]", "ui" + Date.now() + "@example.org");
    for (const field of ["new-password", "confirm-password"])
      await page.fill("[name=" + field + "]", "local-ui-test-2026");
    await page.getByText("Continue", { exact: true }).first().click();
    await page.check("[type=checkbox]");
    await page.getByText("Create account", { exact: true }).first().click();
    await page.waitForSelector(".library");
    if (out) mkdirSync(out, { recursive: true });
    for (const app of apps) {
      await page.setViewportSize({ width: 1280, height: 850 });
      const link = page.locator(".app-rail").getByRole("link", { name: app, exact: true });
      await link.click();
      await page.waitForURL("**/" + app.toLowerCase() + "/**");
      await page.locator(".app-rail").waitFor();
      const geometry = await page.locator(".app-rail-group a").evaluateAll(links =>
        links.map(link => Math.round(link.getBoundingClientRect().top)));
      if (!railGeometry) railGeometry = geometry;
      assert.deepEqual(geometry, railGeometry, `Rail positions differ in ${app}`);
      for (const width of widths) {
        await page.setViewportSize({ width, height: 850 });
        if (width <= 600) {
          const button = page.getByRole("button", { name: "Switch apps", exact: true });
          await button.first().click();
          const dialog = page.getByRole("dialog", { name: "Switch apps" });
          await dialog.waitFor();
          const box = await dialog.boundingBox();
          assert.ok(box && box.x >= -1 && box.y >= -1 && box.x + box.width <= width + 1 && box.y + box.height <= 851, "Clipped app menu");
          await checkLinks(dialog);
          await page.keyboard.press("Escape");
          await dialog.waitFor({ state: "hidden" });
        } else {
          await checkLinks(page.locator(".app-rail"));
        }
        await checkWidth();
        if (app === "Books") {
          const add = page.getByRole("button", { name: "Add book", exact: true });
          assert.ok(await add.isVisible(), "Add book is hidden");
          assert.ok(await add.evaluate(button => [...button.querySelectorAll("span, svg")].some(el => {
            const r = el.getBoundingClientRect(), css = getComputedStyle(el);
            return r.width > 0 && r.height > 0 && css.visibility !== "hidden" &&
              (el.textContent.trim() || el.tagName.toLowerCase() === "svg" ||
                !["none", "normal"].includes(getComputedStyle(el, "::before").content));
          })), "Add book has no visible label or glyph");
        }
        await page.evaluate(() => document.activeElement?.blur());
        await page.mouse.move(0, 0);
        if (out) await page.screenshot({ path: `${out}/${app}-${width}.png` });
      }
      // Keyboard navigation exposes focus-visible styling on the shared rail.
      await page.locator(".app-rail a").first().focus();
      await page.keyboard.press("Tab");
      focus.push({ app, ...await page.evaluate(() => {
        const el = document.activeElement, style = getComputedStyle(el);
        return { label: el.getAttribute("aria-label"), visible: el.matches(":focus-visible"),
          outline: style.outlineStyle, width: style.outlineWidth, shadow: style.boxShadow };
      }) });
      const indicator = focus.at(-1);
      assert.ok(indicator.visible && ((indicator.outline !== "none" && parseFloat(indicator.width) > 0) ||
        indicator.shadow !== "none"), `Missing keyboard focus indicator in ${app}`);
      if (process.env.AXE_SCRIPT) {
        await page.addScriptTag({ path: process.env.AXE_SCRIPT });
        const violations = await page.evaluate(async () => (await axe.run(document, {
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] }
        })).violations.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.map(n => n.target) })));
        axe.push({ app, violations });
      }
      await changeTheme("dark");
      assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
      await checkWidth();
      if (out) await page.screenshot({ path: `${out}/${app}-dark.png` });
      await changeTheme("paper");
    }
    assert.deepEqual(errors, [], "Browser errors");
    console.log(JSON.stringify({ focus, axe }, null, 2));
    const severe = axe.flatMap(({ app, violations }) => violations
      .filter(v => ["serious", "critical"].includes(v.impact)).map(v => ({ app, ...v })));
    assert.deepEqual(severe, [], "Serious or critical accessibility violations");
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
async function checkLinks(container) {
  const links = container.locator(".app-rail-group a");
  const actual = await links.evaluateAll(els => els.map(el => ({
    name: el.getAttribute("aria-label"), href: el.getAttribute("href")
  })));
  assert.deepEqual(actual, [{ name: "Prefill Home", href: "/drive/?home=1" },
    ...[...apps, "Code"].map(name => ({ name, href: "/" + name.toLowerCase() + "/" }))]);
  assert.equal(await container.locator('[aria-current="page"]').count(), 1);
}
