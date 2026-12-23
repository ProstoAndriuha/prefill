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
    await shot("Empty library");
    await size(390, 844);
    await shot("Empty library");
    await click("Switch apps");
    await shot("App switcher");
    await click("Close app menu");
    await click("Browse library");
    await shot("Browse library");
    await close();
    await size(1440, 900);
    await text("＋ Add book");
    await shot("Import from Drive");
    await close();
    const pdf = await paper(),
      book = novel("Tide Lines");
    await upload([
      pdf,
      novel("Field Plates", { fixed: true }),
      novel("River Notes", { rtl: true }),
      novel("The Salt Marsh"),
      novel("A Natural History of Islands"),
      novel("Along the North Shore"),
      novel("Weather at Sea"),
      book,
    ]);
    await wait('[aria-label="Options for Tide Lines"]');
    await idle();
    await shot("Cover grid");
    await click("List view");
    await shot("List with formats");
    await click("Grid view");
    await l('[aria-label="Search books"]').fill("islands");
    await shot("Search results");
    await l('[aria-label="Search books"]').fill("unknown");
    await shot("No matching books");
    await l('[aria-label="Search books"]').fill("");
    await click("Options for Tide Lines");
    await p.getByLabel("Collections (comma separated)").fill("Field studies, Favorites");
    await shot("Book details and collections");
    await click("Download to device");
    await l("dialog[open]").waitFor({ state: "hidden" });
    await click("Field studies");
    await shot("Collection");
    await click("Library");
    await click("Options for Weather at Sea");
    await click("Mark finished");
    await click("Finished");
    await shot("Finished books");
    await click("Library");
    await click("Settings");
    await shot("Settings");
    await close();
    await open("Tide Lines");
    await wait(".lead, .bk-prose h1");
    await idle();
    await shot("EPUB reader");
    const url = p.url();
    await l("[data-footnote]").first().click();
    await shot("Footnote popover");
    await click("Return to book");
    await click("Reading settings");
    await p.getByLabel("Publisher formatting").check();
    await p.waitForFunction(() => getComputedStyle(document.querySelector(".bk-text p")).fontStyle === "italic");
    await shot("Publisher formatting");
    await l(".bk-panel select").nth(1).selectOption("Sepia");
    await shot("Sepia and appearance");
    await l(".bk-panel select").first().selectOption("Spread");
    await close();
    await shot("Two page spread");
    await click("Reading settings");
    await l(".bk-panel select").nth(1).selectOption("Dark");
    await close();
    await shot("Dark reading");
    await click("Reading settings");
    await click("Reset");
    await close();
    await click("Contents");
    await shot("Table of contents");
    await click("Pin contents on left");
    await click("Find in book");
    await l(".bk-panel input").fill("water");
    await wait(".bk-panel button small");
    await shot("Find across chapters");
    await l(".bk-panel input").fill("zzz");
    await p.waitForTimeout(400);
    await shot("Find without matches");
    await close();
    await select(".bk-prose p", 1);
    await shot("Passage selection");
    await click("Note");
    await p.fill("textarea", note);
    await l("input[aria-label=Tags]").fill("coast, research");
    await idle();
    await shot("Study view with side notes");
    for (const dims of [
      [320, 568],
      [390, 844],
      [844, 390],
      [768, 1024],
      [1024, 768],
      [2560, 1440],
    ]) {
      await size(...dims);
      await shot("Note editor");
    }
    await size(1440, 900);
    await click("Attach sketch");
    const pad = await l(".bk-sketch").boundingBox();
    await p.mouse.move(pad.x + 22, pad.y + 72);
    await p.mouse.down();
    for (let i = 1; i < 42; i++) await p.mouse.move(pad.x + 22 + 5 * i, pad.y + 72 + 26 * Math.sin(i / 4));
    await p.mouse.up();
    await shot("Passage sketch");
    await click("Done");
    await click("Unpin");
    await select(".bk-prose p", 2);
    await click("Underline");
    await click("Bookmark");
    await p.fill("textarea", "Start the afternoon walk here");
    await click("Done");
    await l("footer button").last().click();
    await shot("In book notebook");
    await close();
    await click("Next page");
    await p.waitForTimeout(450);
    await shot("Next page");
    await back();
    await idle();
    await shot("Continue reading");
    for (const dims of [
      [320, 568],
      [390, 844],
      [844, 390],
      [768, 1024],
      [1024, 768],
      [2560, 1440],
    ]) {
      await size(...dims);
      await shot("Library");
    }
    await size(1440, 900);
    await click("Notebook");
    await shot("All annotations");
    await l('[aria-label="Tag"]').selectOption("coast");
    await l("summary").click();
    await shot("Filtered export preview");
    for (const format of ["Markdown", "JSON"]) {
      const event = p.waitForEvent("download");
      await click(format);
      const content = fs.readFileSync(await (await event).path(), "utf8");
      assert.ok(content.includes(note));
      if (format === "JSON") assert.match(JSON.parse(content)[0].segments[0].cfi, /^epubcfi/);
    }
    await p.getByLabel("Include private notes").uncheck();
    const event = p.waitForEvent("download");
    await click("JSON");
    assert.ok(!fs.readFileSync(await (await event).path(), "utf8").includes(note));
    await text(note);
    await wait(".bk-box");
    await back();
    assert.equal(await l('[aria-label="Tag"]').inputValue(), "coast");
    await click("Library");
    await open("Field Plates");
    await wait(".bk-fixed");
    await shot("Fixed layout EPUB");
    await back();
    await open("River Notes");
    assert.equal(await l(".bk-scroll").getAttribute("dir"), "rtl");
    await shot("Right to left EPUB");
    await back();
    await click("Options for Coastal Atlas");
    await click("Download to device");
    await l("dialog[open]").waitFor({ state: "hidden" });
    await open("Coastal Atlas");
    await wait(".textLayer span");
    await click("Reading settings");
    await click("Fit page");
    await close();
    await shot("PDF reader");
    await click("Contents");
    await shot("PDF thumbnails");
    await close();
    await click("Tools");
    await shot("Drawing palette");
    await click("Red");
    await click("Pen");
    await stroke([
      [0.16, 0.47],
      [0.27, 0.4],
      [0.35, 0.43],
      [0.45, 0.39],
    ]);
    await stroke([
      [0.2, 0.52],
      [0.35, 0.56],
      [0.52, 0.48],
    ]);
    await click("Done");
    await click("Tools");
    await click("Lasso");
    await stroke([
      [0.1, 0.31],
      [0.63, 0.31],
      [0.63, 0.63],
      [0.1, 0.63],
      [0.1, 0.31],
    ]);
    await wait("text=2 selected");
    await shot("Lasso selection");
    const before = await l(".bk-ink polyline").first().getAttribute("points");
    await stroke([
      [0.25, 0.46],
      [0.31, 0.5],
    ]);
    await click("Larger");
    await p.keyboard.press("ArrowRight");
    assert.notEqual(await l(".bk-ink polyline").first().getAttribute("points"), before);
    await shot("Moved and resized group");
    await click("Delete selection");
    assert.equal(await l(".bk-ink polyline").count(), 0);
    await click("Undo");
    assert.equal(await l(".bk-ink polyline").count(), 2);
    await click("Done");
    for (const [name, points] of [
      [
        "Rectangle",
        [
          [0.1, 0.28],
          [0.65, 0.34],
        ],
      ],
      [
        "Ellipse",
        [
          [0.58, 0.39],
          [0.82, 0.53],
        ],
      ],
      [
        "Arrow",
        [
          [0.86, 0.65],
          [0.73, 0.55],
        ],
      ],
    ]) {
      await click("Tools");
      await click(name);
      await stroke(points);
      await click("Done");
    }
    await shot("PDF shapes and pen");
    await click("Reading settings");
    await click("Rotate 90°");
    await shot("PDF rotation and zoom");
    await click("Reset");
    await close();
    await idle();
    await p.context().setOffline(true);
    await p.reload();
    await wait("[name=password]");
    await shot("Offline unlock");
    await p.fill("[name=password]", password);
    await click("Unlock");
    await wait(".textLayer span");
    await shot("Offline PDF");
    await back();
    await shot("Downloaded books");
    await open("Tide Lines");
    await click("Tools");
    await click("Add note");
    await p.fill("textarea", "Logged without a connection.");
    await p.getByText(/Changes pending/).waitFor();
    await shot("Offline edit waiting to sync");
    await click("Done");
    await p.context().setOffline(false);
    await p.waitForFunction(() => document.querySelector(".bk-sync")?.textContent === "");
    await back();
    await idle();
    const other = await browser.newPage();
    await other.goto(url);
    await other.fill("[name=email]", email);
    await other.fill("[name=password]", password);
    await other.locator("button[type=submit]").first().click();
    await other.waitForSelector(".bk-page");
    await other.locator("footer button").last().click();
    await other.getByText("Logged without a connection.").waitFor();
    await shot("Synced on second browser", other);
    await other.close();
    await click("Options for Tide Lines");
    await shot("Downloaded book details");
    await click("Remove download");
    await l("dialog[open]").waitFor({ state: "hidden" });
    await p.getByRole("link", { name: "Drive", exact: true }).click();
    await wait(".library");
    await text("Books");
    await wait('.listing button:has-text("Tide Lines.epub")');
    await shot("Drive Books filter");
    await l('.listing button:has-text("Tide Lines.epub")').first().click();
    await shot("Open from Drive");
    const download = p.waitForEvent("download");
    await text("Download");
    assert.deepEqual(fs.readFileSync(await (await download).path()), book.buffer);
    await text("Share");
    await text("Anyone with the link");
    await text("Create view-only link");
    const share = await l('input[aria-label="Share link"]').inputValue();
    const anon = await browser.newPage();
    await anon.goto(share);
    await anon.waitForSelector(".share-download");
    await shot("Shared original without notes", anon);
    const saved = anon.waitForEvent("download");
    await anon.locator(".share-download").click();
    assert.deepEqual(fs.readFileSync(await (await saved).path()), book.buffer);
    assert.ok(!(await anon.innerText("body")).includes(note));
    await anon.close();
    assert.deepEqual(errors, []);
    console.log("Gallery checks passed", shots.length);
  } catch (e) {
    console.log("last state", shots.at(-1)?.name, (await p.locator("body").innerText()).slice(-420));
    await p.screenshot({ path: "/tmp/bk-failure.png" });
    throw e;
  } finally {
    await browser.close();
  }
})();
