// Run against the local preview after pnpm build. Uses the same Playwright setup as check-web.
const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

const origin = "http://127.0.0.1:19405";
const sizes = [[390,844], [844,390], [768,1024], [1024,768], [820,1180], [1180,820], [320,568], [667,320]];

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN });
  try {
    const page = await browser.newPage({ hasTouch: true, isMobile: true, serviceWorkers: "block" });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const resize = (width, height) => page.setViewportSize({ width, height });
    const button = name => page.getByRole("button", { name, exact: true }).first().tap();
    const password = "Local-test-only-2026";
    await resize(390, 844);
    await page.goto(origin + "/drive/signup");
    await page.fill("[name=email]", "touch" + Date.now() + "@example.org");
    for (const name of ["new-password", "confirm-password"]) await page.fill("[name=" + name + "]", password);
    await button("Continue");
    await page.check("[type=checkbox]");
    await button("Create account");
    await page.waitForSelector(".library");

    for (const app of ["drive", "docs", "sheets", "books", "journal", "tasks", "notes"]) {
      await resize(390, 844);
      if (app !== "drive") {
        await page.goto(origin + "/" + app + "/");
        await page.waitForSelector(".app-menu-button, [name=password]");
        if (await page.isVisible("[name=password]")) {
          await page.fill("[name=password]", password);
          await button("Unlock");
        }
      }
      if (app === "drive") {
        await button("Open menu");
        await page.tap(".rail-close");
        await page.setInputFiles("input[type=file]", { name: "Project schedule.txt", mimeType: "text/plain", buffer: Buffer.from("Monday") });
        await page.waitForSelector(".listing-name");
      }
      if (app === "docs") {
        await button("New document");
        await page.fill(".ProseMirror", "Project schedule");
        await page.tap(".doc-tools-compact .doc-menu-btn");
        await page.tap(".doc-panel-done");
      }
      if (app === "sheets") {
        await button("New spreadsheet");
        await page.tap(".sheet-bottom-format");
        await page.tap(".sheet-bottom-format");
        await page.getByRole("tab", { name: "Form" }).tap();
        await page.fill(".record-form input", "Monday");
        // Wait through two selection polling intervals before rotating.
        await page.waitForTimeout(1100);
        await resize(1024, 768);
        await page.waitForSelector(".record-form input");
        assert.equal(await page.inputValue(".record-form input"), "Monday");
        await button("Add record");
        await page.getByRole("tab", { name: "Grid" }).tap();
      }
      if (app === "journal") {
        await button("Start a Daily journal");
        await button("Create journal");
        await page.fill("textarea.ink", "Monday");
        await button("Draw");
        await button("Write");
      }
      if (app === "tasks") {
        await page.locator('nav[aria-label="Views"] button').filter({ hasText: "Lists" }).tap();
        await page.fill('[aria-label="New list"]', "Launch");
        await button("Create");
        await button("New task");
        await page.fill('[aria-label="Task title"]', "Review schedule");
        await button("Add task");
        await button("Board");
        await button("+ Add column");
        await page.fill('[aria-label="column name"]', "Ready");
        await page.tap("dialog .nbtn.solid");
        await button("Actions for Review schedule");
        await page.selectOption('[aria-label="Move to"]', { label: "Ready" });
        const ready = page.locator(".board-scroll section").filter({ hasText: "Ready" });
        await ready.getByText("Review schedule").waitFor();
        await resize(844, 390);
        await ready.getByText("Review schedule").tap();
        for (const name of ["Read brief", "Review copy", "Choose image"]) {
          await page.fill("#new-sub", name);
          await page.keyboard.press("Enter");
        }
        await button("Move subtask up: Choose image");
        const subs = page.locator('input[aria-label="Subtask"]');
        await page.locator('[aria-label="Move subtask up: Choose image"]:focus').waitFor();
        assert.equal(await subs.nth(1).inputValue(), "Choose image");
        await page.keyboard.press("Alt+ArrowUp");
        await page.locator('[aria-label="Move subtask down: Choose image"]:focus').waitFor();
        assert.equal(await subs.first().inputValue(), "Choose image");
        await button("Focus");
        await page.waitForSelector(".focus-overlay");
        await button("Exit focus mode (Esc)");
        await page.keyboard.press("Escape");
        await button("List");
        await page.locator(".task-row").filter({ hasText: "Review schedule" }).waitFor();
        await button("Calendar");
        await button("Week");
      }
      if (app === "notes") {
        await button("Create your first note");
        await button("Blank note");
        await page.fill(".ProseMirror", "Project schedule");
        await page.keyboard.press("End");
        await page.keyboard.press("Enter");
        await page.keyboard.type("## Saturday");
        await page.waitForSelector(".ProseMirror h2:has-text('Saturday')");
      }
      for (const [width, height] of sizes) {
        await resize(width, height);
        if (width <= 600 || (width < 960 && height <= 500)) {
          await button("Switch apps");
          await page.waitForSelector("#prefill-apps[open]");
          assert.equal(await page.locator("#prefill-apps nav a").count(), 8);
          await button("Close app menu");
          assert.equal(await page.isVisible(".app-rail"), false);
        } else {
          await page.waitForSelector(".app-rail:visible");
          assert.equal(await page.isVisible(".app-menu-button"), false);
        }
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        const overflow = await page.evaluate(() => [...document.querySelectorAll(
          "html, .bk-head, .bk-work main, .suite, .app-rail-offset, .mast, .doc-tools, .sheet-mobile-bar, .sheet-bottom-panel, .sheet-toolbar, .journal-tools"
        )].filter(el => el.scrollWidth > el.clientWidth + 1).map(el => [el.className, el.clientWidth, el.scrollWidth]));
        assert.deepEqual(overflow, [], app + " " + width + "px " + JSON.stringify(overflow));
        if (app === "notes" || app === "docs") await page.waitForSelector(".ProseMirror:visible");
        if (app === "journal") await page.waitForSelector("textarea.ink:visible");
        if (app === "tasks") await page.waitForSelector('[aria-label="Calendar view"]');
        if (app === "sheets") await page.waitForSelector(".ic-worksheet-sheet-container:visible");
        if (app === "drive") await page.waitForSelector(".listing-name:visible");
      }
      if (app === "notes") {
        await button("Aa Page style");
        await page.waitForSelector('[role="group"][aria-label="Page style"]');
        await button("Aa Page style");
        await button("Switch apps");
        await page.getByRole("link", { name: "Tasks", exact: true }).tap();
        await page.waitForURL(origin + "/tasks/**");
        await page.waitForSelector(".task-nav");
      }
      console.log(app, "passed", sizes.length, "touch layouts");
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})();
