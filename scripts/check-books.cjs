// Run against the local test bucket and preview with PLAYWRIGHT_MODULE and CHROMIUM_BIN.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const app = createRequire(require.resolve("../prefill-notes/apps/notes-web/package.json"));
const { zipSync, strToU8 } = app("fflate");
const { PDFDocument } = app("pdf-lib");
const epub = zipSync({
  mimetype: strToU8("application/epub+zip"),
  "META-INF/container.xml": strToU8('<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>'),
  "book.opf": strToU8(
    '<package><metadata><title>Coastal surveys</title><creator>June Reyes</creator></metadata><manifest><item id="one" href="one.xhtml"/><item id="two" href="two.xhtml"/></manifest><spine><itemref idref="one"/><itemref idref="two"/></spine></package>',
  ),
  "one.xhtml": strToU8(
    '<html><body><h1>Estuaries</h1><p>A tidal channel shifts with each change in discharge.</p><img src="https://example.invalid/pixel"/><script>throw Error("Publisher script")</script>' +
      "<p>At low tide, the outline of the old channel appears beneath the bridge.</p>".repeat(20) +
      "</body></html>",
  ),
  "two.xhtml": strToU8("<html><body><h1>Observations</h1></body></html>"),
});
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN });
  const p = await browser.newPage();
  p.setDefaultTimeout(6500);
  const errors = [];
  p.on("requestfailed", (r) => console.log("failed", new URL(r.url()).pathname));
  p.on("console", (m) => {
    if (m.type() === "error") console.log(m.text().slice(0, 600));
  });
  p.on("pageerror", (e) => {
    errors.push(e.message);
    console.log(e.message);
  });
  p.on("request", (r) => {
    if (r.url().includes("example.invalid")) errors.push("publisher network request");
  });
  p.on("response", (r) => {
    if (r.status() >= 400 && r.status() !== 401) console.log(r.status(), r.url().split("?")[0]);
  });
  const click = (name) => p.getByText(name, { exact: true }).first().click();
  const screenshot = async (name) => {
    if (process.env.SCREENSHOT_DIR) await p.screenshot({ path: process.env.SCREENSHOT_DIR + "/books-" + name + ".png" });
  };
  const check = async () =>
    assert.equal(
      await p.evaluate(() =>
        [...document.querySelectorAll(".bk,.bk-head,.bk-work main,.bk-reader footer,.bk-panel,.bk-dialog")]
          .filter((e) => e.scrollWidth > e.clientWidth + 1)
          .map((e) => e.className)
          .join(","),
      ),
      "",
    );
  try {
    await p.goto("http://127.0.0.1:19405/books/signup");
    await p.fill("[name=email]", "books" + Date.now() + "@example.org");
    for (const f of ["new-password", "confirm-password"]) await p.fill("[name=" + f + "]", "example-qa-test-2026");
    await click("Continue");
    await p.check("[type=checkbox]");
    await click("Create account");
    await p.waitForSelector(".bk-empty");
    await screenshot("empty");
    await p.setInputFiles(".bk-empty input", {
      name: "Coastal.epub",
      mimeType: "application/epub+zip",
      buffer: Buffer.from(epub),
    });
    await p.waitForSelector(".bk-prose h1");
    await screenshot("epub");
    await p
      .locator(".bk-prose p")
      .first()
      .evaluate((el) => {
        const r = new Range();
        r.selectNodeContents(el);
        getSelection().removeAllRanges();
        getSelection().addRange(r);
      });
    await click("Note");
    await p.fill("textarea", "Compare with spring survey");
    for (const [width, height] of [
      [320, 568],
      [390, 844],
      [844, 390],
      [768, 1024],
      [1024, 768],
      [1440, 900],
      [2560, 1440],
    ]) {
      await p.setViewportSize({ width, height });
      await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
      await check();
      // A page must never show a sliver of the next column in its outer margin.
      const clipped = await p.locator(".bk-scroll").evaluate((el) => {
        const box = el.getBoundingClientRect();
        return Array.from(el.querySelectorAll("p")).some((p) =>
          Array.from(p.getClientRects()).some((r) => r.left < box.right - 1 && r.right > box.right + 1),
        );
      });
      assert.equal(clipped, false, "partial EPUB column at " + width);
      if ([390, 1440].includes(width)) await screenshot("note" + width);
    }
    await click("Attach sketch");
    const pad = await p.locator(".bk-sketch").boundingBox();
    await p.mouse.move(pad.x + 30, pad.y + 30);
    await p.mouse.down();
    await p.mouse.move(pad.x + 110, pad.y + 95, { steps: 10 });
    await p.mouse.up();
    await click("Done");
    await p.setViewportSize({ width: 1100, height: 780 });
    await p.getByLabel("Next page").click();
    await p.waitForFunction(() => document.querySelector(".bk-scroll")?.scrollLeft > 100);
    await screenshot("second");
    await p.getByLabel("Previous page").click();
    await p.getByLabel("Back to library").click();
    await p.waitForSelector(".bk-hero");
    await screenshot("library");
    await p.getByLabel("Options for Coastal surveys").click();
    await click("Download to device");
    await p.waitForSelector("dialog[open]", { state: "hidden" });
    await p.context().setOffline(true);
    await p.reload();
    await p.fill("[name=password]", "example-qa-test-2026");
    await click("Unlock");
    await p.locator(".bk-open").first().click();
    await p.waitForSelector(".bk-box");
    await screenshot("offline");
    await p.context().setOffline(false);
    await p.waitForFunction(() => document.querySelector(".bk-sync")?.textContent === "");
    await p.getByLabel("Back to library").click();
    await click("＋ Add book");
    const pdf = await PDFDocument.create();
    for (let i = 0; i < 3; i++) pdf.addPage([500, 680]).drawText("Coastal observations " + (i + 1), { x: 40, y: 580, size: 21 });
    await p.setInputFiles("dialog input[type=file]", {
      name: "Observations.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(await pdf.save()),
    });
    await p.waitForSelector(".textLayer span");
    await screenshot("pdf");
    await p
      .locator(".textLayer span")
      .first()
      .evaluate((el) => {
        const r = new Range();
        r.selectNodeContents(el);
        getSelection().removeAllRanges();
        getSelection().addRange(r);
      });
    await click("Highlight");
    await p.waitForSelector(".bk-box");
    await click("Tools");
    await click("Pen");
    const paper = await p.locator(".bk-pdf").first().boundingBox();
    await p.mouse.move(paper.x + 30, paper.y + 50);
    await p.mouse.down();
    await p.mouse.move(paper.x + 180, paper.y + 120, { steps: 10 });
    await p.mouse.up();
    await p.waitForSelector(".bk-ink polyline");
    await click("Undo");
    await p.waitForSelector(".bk-ink polyline", { state: "detached" });
    await click("Redo");
    await click("Done");
    await click("Tools");

    const output = p.waitForEvent("download");
    await click("Export annotated PDF");
    await click("Download copy");
    const copy = await PDFDocument.load(require("node:fs").readFileSync(await (await output).path()));
    assert.equal(copy.getPageCount(), 3);
    await p.keyboard.press("Escape");
    await p.getByLabel("Back to library").click();
    await p.locator(".bk-nav button").filter({ hasText: "Notebook" }).click();
    await click("Compare with spring survey");
    await p.waitForSelector(".bk-box");
    await p.getByLabel("Back to library").click();
    await p.getByRole("link", { name: "Drive", exact: true }).click();
    await p.waitForSelector(".library");
    await click("Books");
    await p.waitForSelector('.listing button:has-text("Coastal.epub")');
    await p.locator('.listing button:has-text("Coastal.epub")').first().click();
    await click("Open in Books");
    await p.waitForSelector(".bk-box");
    await p.locator(".bk-reader footer button").last().click();
    await p.getByText("Compare with spring survey").waitFor();
    await click("Edit");
    await p.waitForSelector(".bk-sketch polyline");
    await p.context().setOffline(true);
    await p.fill("textarea", "Edited offline");
    await p.getByText(/Changes pending/).waitFor();
    await p.context().setOffline(false);
    await p.waitForFunction(() => document.querySelector(".bk-sync")?.textContent === "");
    await p.reload();
    await p.fill("[name=password]", "example-qa-test-2026");
    await click("Unlock");
    await p.waitForSelector(".bk-box");
    await p.locator(".bk-reader footer button").last().click();
    await p.getByText("Edited offline").waitFor();
    assert.deepEqual(errors, []);
    console.log("Books import, selection, note, responsive layout, Drive and reopen passed");
  } catch (e) {
    await screenshot("error");
    console.log((await p.locator("body").innerText()).slice(-500));
    throw e;
  } finally {
    await browser.close();
  }
})();
