// Deterministic UI integration test against the disposable local Books stack.
// The catalog and public file responses are fixtures. Drive upload and reopen use the real local stack.
// Set PLAYWRIGHT_MODULE and CHROMIUM_BIN as in check-books.cjs.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const origin = process.env.BOOKS_TEST_ORIGIN || "http://127.0.0.1:19405";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(origin).hostname), "Use the local test stack");
const sample = fs.readFileSync(
  path.join(__dirname, "../prefill-notes/apps/notes-web/public/free-books/jane-austen_pride-and-prejudice.epub"),
);
const cover = fs.readFileSync(
  path.join(__dirname, "../prefill-notes/apps/notes-web/public/free-books/jane-austen_pride-and-prejudice.jpg"),
);
const sources = ["gutenberg", "openlibrary", "standard"];
const fixture = (source, id, title, author, can_read = true) => ({
  id,
  title,
  author,
  language: "en",
  source,
  can_read,
  description: "A catalog edition for testing.",
  source_url: "https://example.org/book/" + id,
  cover: id === "113" || id === "501" ? null : "/drive/api/books/cover/" + source + "/" + id,
});

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  const searches = [],
    files = [],
    covers = [],
    errors = [];
  let failNext = true;
  page.on("pageerror", (e) => errors.push(e.message));
  await context.route("**/drive/api/books/**", async (route) => {
    const url = new URL(route.request().url());
    const segments = url.pathname.split("/");
    const operation = segments[4];
    if (operation === "search") {
      const source = url.searchParams.get("source");
      const q = url.searchParams.get("q") || "";
      const n = Number(url.searchParams.get("page"));
      searches.push({ source, q, n, language: url.searchParams.get("language"), genre: url.searchParams.get("genre") });
      if (q === "Rate test" && failNext) {
        failNext = false;
        return route.fulfill({ status: 429, headers: { "retry-after": "1" }, json: { error: "rate_limited" } });
      }
      let books = [];
      if (q === "Secret Garden") {
        if (n === 2) books = [fixture(source, "201", "Another " + source, "A Writer")];
        else if (source === "gutenberg") books = [fixture(source, "113", "The Secret Garden", "Frances Hodgson Burnett")];
        else if (source === "openlibrary")
          books = [
            fixture(source, "501", "Borrowed Volume", "A Writer", false),
            fixture(source, "502", "The Secret Garden", "Frances Hodgson Burnett", false),
          ];
        else books = [fixture(source, "writer_room", "A Room of One's Own", "Virginia Woolf")];
      } else if (q === "Other edition") {
        books = [fixture("standard", "other_edition", "The Secret Garden", "Frances Hodgson Burnett")];
      }
      return route.fulfill({ json: { books, next_page: q === "Secret Garden" && n === 1 ? 2 : null, source } });
    }
    if (operation === "file") {
      files.push(url.pathname);
      return route.fulfill({ status: 200, contentType: "application/epub+zip", body: sample });
    }
    if (operation === "cover") {
      covers.push(url.pathname);
      return route.fulfill({ status: 200, contentType: "image/jpeg", body: cover });
    }
    return route.fulfill({ status: 404 });
  });
  const button = (name) => page.getByRole("button", { name, exact: true }).first();
  const click = (name) => button(name).click();
  const dialog = page.getByRole("dialog", { name: "Free edition" });
  const search = page.getByRole("searchbox", { name: "Search free ebooks" });
  const submit = () => click("Search libraries");
  const waitIdle = () => page.waitForFunction(() => !document.querySelector(".bk-sync")?.textContent.includes("Saving"));
  try {
    await page.goto(origin + "/books/signup");
    await page.fill("[name=email]", "dynamic" + Date.now() + "@example.org");
    for (const name of ["new-password", "confirm-password"]) await page.fill("[name=" + name + "]", "example-qa-test-2026");
    await click("Continue");
    await page.check("[type=checkbox]");
    await click("Create account");
    await page.locator(".bk-empty").waitFor();
    await click("Explore free books");
    await page.locator(".bkd-card").first().waitFor();
    await page.waitForTimeout(500);
    assert.equal(searches.filter((r) => r.source === "openlibrary").length, 0, "No Open Library calls on landing");

    await search.fill("Secret Garden");
    await page.waitForTimeout(800);
    assert.equal(searches.filter((r) => r.q === "Secret Garden").length, 0, "No search while typing");
    await submit();
    await button("Details for The Secret Garden").waitFor();
    await button("Details for Borrowed Volume").waitFor();
    const fallback = button("Details for Borrowed Volume").locator('img[data-cover-art="illustrated"]');
    await fallback.waitFor();
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll('img[data-cover-art="illustrated"]')).every(
        (img) => img.complete && img.naturalWidth > 0,
      ),
    );
    const art = await page.locator('img[data-cover-art="illustrated"]').evaluateAll((imgs) => imgs.map((img) => img.src));
    assert.ok(new Set(art).size >= 2, "Missing covers have distinct illustrated artwork");
    assert.deepEqual(new Set(searches.filter((r) => r.q === "Secret Garden").map((r) => r.source)), new Set(sources));
    assert.equal(
      await page.getByRole("button", { name: "Details for The Secret Garden", exact: true }).count(),
      1,
      "Readable edition takes precedence over a borrowing-only duplicate",
    );

    await click("Details for Borrowed Volume");
    await dialog.getByRole("link", { name: /View or borrow at Open Library/ }).waitFor();
    assert.equal(await dialog.locator('img[data-cover-art="illustrated"]').count(), 1);
    assert.equal(await dialog.getByRole("button", { name: "Read now" }).count(), 0);
    await dialog.getByRole("button", { name: "Close" }).click();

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
      const overflow = await page
        .locator(".bkd,.bkd-controls,.bkd-grid,.bkd-search")
        .evaluateAll((nodes) => nodes.filter((n) => n.scrollWidth > n.clientWidth + 2).map((n) => n.className));
      assert.deepEqual(overflow, [], "No horizontal overflow at " + width);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await click("Load more books");
    await button("Details for Another gutenberg").waitFor();
    assert.ok(
      searches.some((r) => r.n === 2),
      "Next pages requested",
    );

    await click("Details for The Secret Garden");
    await dialog.getByRole("button", { name: "Read now" }).click();
    await page.locator(".bk-prose").first().waitFor();
    await waitIdle();
    assert.equal(files.length, 1);
    assert.match(files[0], /\/file\/gutenberg\/113$/);
    await click("Back to library");
    await click("Library");
    await page
      .locator(".bk-open")
      .filter({ hasText: "The Secret Garden" })
      .first()
      .locator('img[data-cover-art="illustrated"]')
      .waitFor();
    await click("Discover");
    await search.fill("Secret Garden");
    await submit();
    await click("Details for The Secret Garden");
    await dialog.getByRole("button", { name: "Read saved copy" }).click();
    await page.locator(".bk-prose").first().waitFor();
    assert.equal(files.length, 1, "Reopening uses encrypted Drive storage");
    await click("Back to library");
    await click("Discover");

    await search.fill("Other edition");
    await page.getByLabel("Library source").selectOption("standard");
    await submit();
    await click("Details for The Secret Garden");
    await dialog.getByRole("button", { name: "Read similar saved book" }).waitFor();
    await dialog.getByRole("button", { name: "Read now" }).waitFor();
    await dialog.getByRole("button", { name: "Close" }).click();

    await page.getByLabel("Language").selectOption("fr");
    await page.getByLabel("Genre").selectOption("Romance");
    await page.getByLabel("Catalog sort").selectOption("new");
    await page.waitForTimeout(300);
    await search.fill("Rate test");
    await submit();
    await page.getByText(/Standard Ebooks · This library is receiving too many requests/).waitFor();
    await page.waitForTimeout(1200);
    await click("Retry");
    await page.getByText("No matching books").waitFor();
    assert.ok(searches.some((r) => r.q === "Rate test" && r.language === "fr" && r.genre === "Romance"));
    await context.setOffline(true);
    await page.getByText(/You are offline/).waitFor();
    await context.setOffline(false);
    assert.deepEqual(errors, []);
    console.log(
      "Dynamic Books discovery, pagination, privacy, responsive layouts, retry, edition choice and encrypted reopen passed",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
