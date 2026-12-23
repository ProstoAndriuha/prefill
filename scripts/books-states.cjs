const assert = require("node:assert/strict");
const { novel, paper } = require("./books-fixtures.cjs");
module.exports = async ({
  p,
  l,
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
  errors,
}) => {
  const book = novel("Estuary Walks"),
    pdf = await paper(80);
  const bytes = async () =>
    p.evaluate(
      async () =>
        (await (await fetch("/drive/api/account/me", { headers: { "x-prefill-app": "drive" } })).json()).plan.storage_used_bytes,
    );
  const empty = await bytes();
  await click("Notebook");
  await shot("Empty notebook");
  await click("Reading");
  await shot("Empty reading list");
  await click("Library");
  await upload({ name: "Survey.txt", mimeType: "text/plain", buffer: Buffer.from("unsupported") });
  await wait(".bk-alert");
  await shot("Unsupported format");
  await click("Dismiss");
  await upload({ name: "Damaged.epub", mimeType: "application/epub+zip", buffer: Buffer.from("invalid archive") });
  await wait(".bk-reader [role=alert]");
  await shot("Damaged EPUB");
  await back();
  await idle();
  await p.route(
    "**/drive/api/blobs",
    async (route) => {
      await new Promise((done) => setTimeout(done, 1400));
      await route.continue().catch(() => {});
    },
    { times: 1 },
  );
  await upload(novel("Canceled"));
  await wait("text=Cancel upload");
  await shot("Upload in progress");
  await click("Cancel upload");
  await wait(".bk-alert");
  await shot("Upload canceled");
  await click("Dismiss");
  await p.route(
    "**/drive/api/blobs",
    (r) => r.fulfill({ status: 413, contentType: "application/json", body: JSON.stringify({ error: "storage_limit" }) }),
    { times: 1 },
  );
  await upload(book);
  await wait(".bk-alert");
  await shot("Quota error and retry");
  await click("Retry uploads");
  await wait(".bk-prose h1");
  await idle();
  await back();
  const once = await bytes();
  assert.ok(once > empty);
  await upload(book);
  await wait('dialog[aria-label="Already in Drive"]');
  await shot("Duplicate book choice");
  await click("Open existing");
  await wait(".bk-page");
  await idle();
  await back();
  assert.equal(await l(".bk-open").filter({ hasText: "Estuary Walks" }).count(), 1);
  assert.ok(Math.abs((await bytes()) - once) < book.buffer.length);
  const t = Date.now();
  await upload(pdf);
  await wait(".textLayer span");
  console.log("PDF import to first text", Date.now() - t, "ms");
  await click("Contents");
  await l(".bk-contents button").nth(1).click();
  await settle();
  await p.waitForFunction(() => document.querySelector('[data-page="1"] canvas')?.width > 0);
  await shot("Scan without a text layer");
  await click("Find in book");
  await l(".bk-panel input").fill("unmatchedterm");
  await p.getByText(/No matches/).waitFor();
  await shot("Scan search guidance");
  await close();
  await click("Contents");
  await l(".bk-contents button").last().click();
  await p.waitForFunction(
    () =>
      document.querySelector('[data-page="79"] canvas')?.width > 0 &&
      document.querySelector('[data-page="0"] canvas')?.width === 0,
  );
  await p.waitForFunction(() => Array.from(document.querySelectorAll(".bk-page canvas")).filter((c) => c.width).length < 8);
  console.log("Live PDF canvases", await l(".bk-page canvas").evaluateAll((nodes) => nodes.filter((el) => el.width).length));
  await shot("Last page of a long PDF");
  await p.keyboard.press("Home");
  await settle();
  await click("Reading settings");
  await l(".bk-panel select").first().selectOption("Spread");
  await click("Fit page");
  await close();
  await settle();
  await shot("PDF spread");
  await click("Reading settings");
  await p.getByLabel("Show cover alone").check();
  await p.getByLabel("Crop outer margins").check();
  await close();
  await shot("Cover offset and cropped margins");
  await click("Reading settings");
  await click("Reset");
  await click("Fit page");
  await close();
  await settle();
  await click("Tools");
  await click("Blue");
  await click("Region");
  await stroke([
    [0.1, 0.38],
    [0.48, 0.59],
  ]);
  await click("Done");
  await click("Tools");
  await click("Pin");
  await stroke([[0.73, 0.44]]);
  await p.fill("textarea", "The soundings here need a second visit.");
  await shot("Pinned PDF note");
  await click("Done");
  await click("Tools");
  await click("Export annotated PDF");
  await wait(".bk-panel img");
  await shot("Annotated PDF preview");
  await p.getByLabel("Include private comments").uncheck();
  await wait(".bk-panel img");
  await shot("PDF export excluding comments");
  await close();
  await size(390, 844);
  await shot("Mobile PDF");
  await click("Tools");
  await shot("Mobile drawing tools");
  await close();
  await back();
  await click("Options for Coastal Atlas");
  await shot("Mobile book details");
  await click("Remove from library");
  assert.equal(await l(".bk-open").filter({ hasText: "Coastal Atlas" }).count(), 0);
  await text("＋ Add book");
  await shot("Mobile Drive picker");
  await l("dialog button").filter({ hasText: "Coastal Atlas.pdf" }).click();
  await wait(".bk-ink rect");
  await shot("Readded book with marks intact");
  await back();
  await open("Estuary Walks");
  await shot("Phone reading");
  await click("Reading settings");
  await shot("Mobile typography");
  await close();
  await click("Contents");
  await shot("Mobile contents");
  await close();
  await click("Find in book");
  await l(".bk-panel input").fill("river");
  await wait(".bk-panel small");
  await shot("Mobile find results");
  await close();
  await select(".bk-text p", 1);
  await shot("Mobile selection");
  await p.keyboard.press("n");
  await p.fill("textarea", "Repeat this walk at high tide.");
  await shot("Mobile note draft");
  await click("Done");
  await l("footer button").last().click();
  await shot("Mobile notebook");
  await close();
  await size(1280, 820);
  await click("Reading settings");
  await l(".bk-panel select").first().selectOption("Continuous");
  await close();
  await settle();
  await l(".bk-prose td").first().click();
  await shot("Expanded table");
  await click("Return to book");
  await click("Reading settings");
  await click("Toggle vertical text");
  await close();
  await shot("Vertical writing mode");
  await click("Reading settings");
  await click("Reset");
  await close();
  await select(".bk-text p", 0);
  await click("Extend selection");
  await shot("Extending selection across chapters");
  await click("Contents");
  await click("Reading the tide");
  await select(".bk-text p", 1);
  await click("Highlight");
  await l("footer button").last().click();
  await shot("Cross chapter highlight");
  await close();
  await back();
  await idle();
  await click("Options for Estuary Walks");
  await click("Show in Drive");
  await wait(".fd-more-btn");
  await p.click(".fd-more-btn");
  await text("Move to…");
  await shot("Drive move destination");
  await l(".fd-move-list button").first().click();
  await settle();
  if (!(await l(".fd-more-btn").isVisible())) {
    await l('.listing button:has-text("Estuary Walks.epub")').first().click();
  }
  await p.click(".fd-more-btn");
  await text("Delete everywhere…");
  await shot("Drive trash confirmation");
  await text("Move to Trash");
  await l("nav button").filter({ hasText: "Trash" }).first().click();
  await l('.listing button:has-text("Estuary Walks.epub")').first().click();
  await shot("Book in Drive trash");
  await text("Restore");
  await settle();
  await p.getByRole("link", { name: "Books", exact: true }).click();
  await wait(".bk-open");
  await open("Estuary Walks");
  await l("footer button").last().click();
  await p.getByText("Repeat this walk at high tide.").waitFor();
  await shot("Restored book and notebook");
  await back();
  await click("Options for Estuary Walks");
  await click("Download to device");
  await l("dialog[open]").waitFor({ state: "hidden" });
  // A new edition should be independent. Fail the private reading record after the file commits.
  let uploads = 0,
    writes = 0,
    failReading = true;
  p.on("request", (req) => {
    if (req.url().endsWith("/drive/api/blobs") && req.method() === "POST") uploads++;
  });
  await p.route("**/drive/api/records/*", (route) => {
    if (route.request().method() === "PUT" && ++writes > 1 && failReading)
      return route.fulfill({ status: 503, json: { error: "unavailable" } });
    return route.continue();
  });
  await upload(book);
  await click("Keep both");
  await wait(".bk-prose h1");
  await wait(".bk-sync button");
  await shot("Reading data pending after import");
  failReading = false;
  await p.click(".bk-sync button");
  await l(".bk-sync button").waitFor({ state: "hidden" });
  await idle();
  assert.equal(uploads, 1);
  await l("footer button").last().click();
  assert.equal(await p.getByText("Repeat this walk at high tide.").count(), 0);
  await shot("New edition with separate notes");
  await back();
  await idle();
  await shot("Both editions in library");
  await click("Settings");
  await click("Sign out");
  await wait("[name=email]");
  await p.context().setOffline(true);
  await p.reload();
  await p.getByText(/reach the server/).waitFor();
  await shot("Offline after sign out");
  await p.context().setOffline(false);
};
