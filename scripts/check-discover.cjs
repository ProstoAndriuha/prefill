// Run against the disposable local Books test stack. Uses a new test account.
// Set PLAYWRIGHT_MODULE and CHROMIUM_BIN as for check-books.cjs.
// Optional SCREENSHOT_DIR saves the responsive discovery states.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const origin = process.env.BOOKS_TEST_ORIGIN || "http://127.0.0.1:19405";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(origin).hostname), "Use the local test stack");
const out = process.env.SCREENSHOT_DIR;
if (out) fs.mkdirSync(out, { recursive: true });

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const errors = [],
    outside = [];
  // The local object store carries encrypted files in the disposable test stack.
  const allowedOrigins = new Set([new URL(origin).origin, "http://127.0.0.1:19406"]);
  let editionRequests = 0;
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (url.pathname.startsWith("/books/free-books/") && url.pathname.endsWith(".epub")) editionRequests++;
    if (!allowedOrigins.has(url.origin)) outside.push(url.origin);
  });
  const click = (name) => page.getByRole("button", { name, exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Free edition" });
  const idle = () => page.waitForFunction(() => !document.querySelector(".bk-sync")?.textContent.includes("Saving"));
  const shot = async (name) => {
    if (out) await page.screenshot({ path: path.join(out, name + ".png") });
  };
  const checkWidth = async () => {
    const overflow = await page
      .locator(".bkd, .bkd-grid, .bkd-feature, .bkd-heading")
      .evaluateAll((nodes) => nodes.filter((n) => n.scrollWidth > n.clientWidth + 2).map((n) => n.className));
    assert.deepEqual(overflow, [], "Discovery should fit the viewport");
  };
  try {
    await page.goto(origin + "/books/signup");
    await page.fill("[name=email]", "discover" + Date.now() + "@example.org");
    for (const name of ["new-password", "confirm-password"]) await page.fill("[name=" + name + "]", "example-qa-test-2026");
    await click("Continue");
    await page.check("[type=checkbox]");
    await click("Create account");
    await page.locator(".bk-empty").waitFor();
    await click("Explore free books");
    await page.locator(".bkd-card").first().waitFor();
    const first = await page.locator(".bkd-card").first().getAttribute("aria-label");
    assert.ok(first?.startsWith("Details for "));
    const title = first.slice("Details for ".length);

    for (const [width, height] of [
      [320, 568],
      [390, 844],
      [844, 390],
      [768, 1024],
      [1024, 768],
      [1440, 900],
      [2560, 1440],
    ]) {
      await page.setViewportSize({ width, height });
      await checkWidth();
      await shot("discover-" + width + "x" + height);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    const search = page.getByRole("searchbox", { name: "Search free ebooks" });
    await search.fill("Zebra & Moon");
    await page.getByText("No matching books").waitFor();
    assert.equal(
      await page.getByRole("link", { name: /Search Project Gutenberg/ }).getAttribute("href"),
      "https://www.gutenberg.org/ebooks/search/?query=Zebra%20%26%20Moon",
    );
    assert.equal(
      await page.getByRole("link", { name: /Search Open Library/ }).getAttribute("href"),
      "https://openlibrary.org/search?q=Zebra%20%26%20Moon",
    );
    await shot("discover-external-search");
    await click("Clear filters");
    await page.getByRole("button", { name: first, exact: true }).click();
    await dialog.waitFor();
    await shot("discover-edition");

    // A failed public edition fetch should leave the details open and allow a retry.
    await page.route("**/free-books/*.epub", (route) => route.fulfill({ status: 503 }), { times: 1 });
    await dialog.getByRole("button", { name: "Read now" }).click();
    await dialog.getByRole("alert").waitFor();
    await dialog.getByRole("button", { name: "Add to library" }).click();
    await page.locator(".bk-open").filter({ hasText: title }).first().waitFor();
    await idle();
    assert.equal(await page.locator(".bk-open").filter({ hasText: title }).count(), 1);
    const requestsAfterAdd = editionRequests;

    await click("Options for " + title);
    await click("Remove from library");
    assert.equal(await page.locator(".bk-open").filter({ hasText: title }).count(), 0);
    await click("Discover");
    await page.getByRole("button", { name: first, exact: true }).click();
    await dialog.getByRole("button", { name: "Read saved copy" }).click();
    await page.locator(".bk-page").first().waitFor();
    await idle();
    await click("Back to library");
    await click("Library");
    await page.locator(".bk-open").filter({ hasText: title }).first().waitFor();
    assert.equal(await page.locator(".bk-open").filter({ hasText: title }).count(), 1);
    assert.equal(editionRequests, requestsAfterAdd, "Reopening must not fetch or upload the edition again");

    await page.reload();
    await page.waitForFunction(() => document.querySelector('[name="password"]') || document.querySelector(".bk-open"));
    if (await page.locator('[name="password"]').count()) {
      await page.fill('[name="password"]', "example-qa-test-2026");
      await click("Unlock");
    }
    await page.locator(".bk-open").filter({ hasText: title }).first().waitFor();
    await click("Discover");
    await page.getByRole("button", { name: first, exact: true }).click();
    await dialog.getByRole("button", { name: "Read saved copy" }).waitFor();
    assert.equal(editionRequests, requestsAfterAdd);
    assert.deepEqual(errors, [], "No page errors");
    assert.deepEqual(outside, [], "External search links must not send requests before a click");
    console.log("Discovery, external search, failed fetch, saved copy and library restoration passed");
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
