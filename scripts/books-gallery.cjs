// Disposable local test stack only. No production data or links.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path");
const { novel, paper } = require("./books-fixtures.cjs");
const dir = path.resolve(process.env.SCREENSHOT_DIR || "../previews/prefill-books-release");
fs.mkdirSync(dir, { recursive: true });
const origin = "http://127.0.0.1:19405",
  password = "example-qa-test-2026",
  email = "atlas" + Date.now() + "@example.org";
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN });
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const errors = [],
    shots = [],
    extra = process.env.BOOKS_EXTRA === "1";
  p.on("pageerror", (e) => {
    errors.push(e.message);
    console.log(e.message);
  });
  p.on("request", (r) => {
    if (r.url().includes("example.invalid")) errors.push("publisher network request");
  });
  p.setDefaultTimeout(7500);
  const l = (s) => p.locator(s),
    btn = (name) => p.getByRole("button", { name, exact: true }).first(),
    click = (name) => btn(name).click(),
    text = (t) => p.getByText(t, { exact: true }).first().click(),
    back = () => click("Back to library"),
    close = () => click("Close"),
    wait = (s) => p.waitForSelector(s);
  const settle = async () => {
    await p.evaluate(() => document.fonts.ready);
    await p.waitForTimeout(175);
  };
  const size = async (width, height) => {
    await p.setViewportSize({ width, height });
    await settle();
  };
  const idle = () => p.waitForFunction(() => !document.querySelector(".bk-sync")?.textContent.includes("Saving"));
  async function shot(name, page = p) {
    await page.waitForTimeout(185);
    const { width, height } = page.viewportSize();
    const file =
      String(shots.length + (extra ? 101 : 1)).padStart(3, "0") +
      "-" +
      name.toLowerCase().replace(/[^a-z0-9]+/g, "-") +
      "-" +
      width +
      ".png";
    const bad = await page.evaluate(() =>
      Array.from(document.querySelectorAll(".bk,.bk-head,.bk-work main,.bk-reader footer,.bk-panel,.bk-dialog[open]"))
        .filter((e) => e.scrollWidth > e.clientWidth + 2)
        .map((e) => [e.className, e.scrollWidth, e.clientWidth]),
    );
    if (bad.length) errors.push([name, width, bad]);
    await page.screenshot({
      path: path.join(dir, file),
      animations: "disabled",
      mask: [page.locator('input[aria-label="Share link"]')],
    });
    shots.push({ name, file, width, height });
    console.log(file);
    fs.writeFileSync(path.join(dir, extra ? "more.json" : "captures.json"), JSON.stringify(shots, null, 2));
  }
  const upload = async (files) => {
    await text("＋ Add book");
    await l("dialog input[type=file]").setInputFiles(files);
  };
  const open = async (name) => {
    await l(".bk-open").filter({ hasText: name }).first().click();
    await wait(".bk-page");
  };
  const select = async (sel, n = 0) => {
    await l(sel)
      .nth(n)
      .evaluate((el) => {
        const r = new Range();
        r.selectNodeContents(el);
        getSelection().removeAllRanges();
        getSelection().addRange(r);
      });
    await wait(".bk-tools");
  };
  const note = "Compare the winter chart with the spring soundings.";
  const stroke = async (pts) => {
    const b = await l(".bk-page").first().boundingBox();
    for (const [i, [x, y]] of pts.entries()) {
      await p.mouse.move(b.x + b.width * x, b.y + b.height * y, { steps: i ? 9 : 1 });
      if (!i) await p.mouse.down();
    }
    await p.mouse.up();
  };
  try {
    await p.goto(origin + "/books/");
    await wait("[name=email]");
    if (!extra) await shot("Sign in");
    await p.goto(origin + "/books/signup");
    await wait("[name=email]");
    if (!extra) await shot("Create account");
    await p.fill("[name=email]", email);
    for (const n of ["new-password", "confirm-password"]) await p.fill("[name=" + n + "]", password);
    await click("Continue");
    await p.check("[type=checkbox]");
    await click("Create account");
    await wait(".bk-empty");
    if (extra) {
      await require("./books-states.cjs")({
        p,
        l,
        btn,
        click,
        text,
        back,
        close,
        wait,
        settle,
        size,
        idle,
        shot,
        upload,
        open,
        select,
        stroke,
        origin,
        password,
        email,
        errors,
      });
      assert.deepEqual(errors, []);
      console.log("Additional gallery checks passed", shots.length);
      return;
    }
    const context = { p, l, click, text, close, back, size, shot, upload, wait, idle, novel, paper,
      open, select, stroke, note, assert, fs, browser, password, email, errors, shots };
    const book = await require("./books-gallery-library.cjs")(context);
    const url = await require("./books-gallery-reader.cjs")(context);
    Object.assign(context, { book, url });
    await require("./books-gallery-notebook.cjs")(context);
    await require("./books-gallery-pdf.cjs")(context);
    await require("./books-gallery-offline.cjs")(context);
  } catch (e) {
    console.log("last state", shots.at(-1)?.name, (await p.locator("body").innerText()).slice(-420));
    await p.screenshot({ path: "/tmp/bk-failure.png" });
    throw e;
  } finally {
    await browser.close();
  }
})();
