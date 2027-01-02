const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
(async () => {
  const stage = process.env.STAGE_STORAGE === "1";
  if (!stage && process.env.TEST_BUCKET !== "1") throw Error("Use the local bucket fixture or local Docker staging");
  const { previewOrigin } = await import("./ports.mjs");
  const origin = stage ? "http://127.0.0.1:19505" : previewOrigin;
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN });
  let context = await browser.newContext({ acceptDownloads: true });
  let p = await context.newPage();
  const parts = [];
  const configure = async () => {
    await p.addInitScript(() => Object.defineProperty(window, "showDirectoryPicker", { value: undefined }));
    p.setDefaultTimeout(30000);
    p.on("pageerror", (e) => {
      console.log("ERROR", e.message);
      process.exitCode = 1;
    });
    p.on("response", (r) => {
      if (r.status() >= 400) console.log(r.status(), r.url().split("?")[0]);
    });
    p.on("response", (r) => {
      const url = new URL(r.url());
      const params = [...url.searchParams.keys()].map(k => k.toLowerCase());
      if (r.request().method() === "PUT" && params.includes("partnumber") && params.includes("uploadid") && params.includes("x-amz-signature"))
        parts.push({ status: r.status(), number: url.searchParams.get("partNumber") });
    });
  };
  await configure();
  const click = (s) =>
    ["Attachments", "My files", "Trash"].includes(s)
      ? p.locator("nav button").filter({ hasText: s }).click()
      : p.getByText(s, { exact: true }).first().click();
  try {
    const email = "local" + Date.now() + "@example.org";
    const password = "example-qa-test-2026";
    await p.goto(origin + "/drive/signup");
    await p.fill("[name=email]", email);
    for (const f of ["new-password", "confirm-password"]) await p.fill("[name=" + f + "]", password);
    await click("Continue");
    await p.check("[type=checkbox]");
    await click("Create account");
    await p.waitForSelector(".library");
    await p.setInputFiles("[type=file]", { name: "Data.txt", mimeType: "text/plain", buffer: Buffer.from("test file") });
    await p.waitForSelector('.listing button:has-text("Data.txt")');
    if (process.env.SCREENSHOT_DIR) await p.screenshot({ path: process.env.SCREENSHOT_DIR + "/drive-page.png" });
    if (stage) {
      const payload = require("node:crypto").randomBytes(9 * 1024 * 1024);
      await p.setInputFiles("[type=file]", {
        name: "Big.bin", mimeType: "application/octet-stream", buffer: payload,
      });
      await p.waitForSelector('.listing button:has-text("Big.bin")');
      if (new Set(parts.filter(x => x.status >= 200 && x.status < 300).map(x => x.number)).size < 2)
        throw Error("Expected at least two successful signed multipart PUTs");
      const verifyDownload = async () => {
        await p.click('.listing button:has-text("Big.bin")');
        const [save] = await Promise.all([p.waitForEvent("download"), click("Download")]);
        const bytes = require("node:fs").readFileSync(await save.path());
        if (!bytes.equals(payload)) throw Error("Multipart download differs from original");
        await click("Close ×");
      };
      await p.reload();
      await p.fill("[name=password]", password);
      await click("Unlock");
      await p.waitForSelector('.listing button:has-text("Big.bin")');
      await verifyDownload();
      await context.close();
      context = await browser.newContext({ acceptDownloads: true });
      p = await context.newPage();
      await configure();
      await p.goto(origin + "/drive/login");
      await p.fill("[name=email]", email);
      await p.fill("[name=password]", password);
      await click("Sign in");
      await p.waitForSelector('.listing button:has-text("Big.bin")');
      await verifyDownload();
      await p.click('.listing button:has-text("Big.bin")');
      await p.click(".fd-more-btn");
      await p.getByRole("menuitem", { name: "Move to Trash…", exact: true }).click();
      await click("Move to Trash");
      await click("Trash");
      await p.click('button:has-text("Big.bin")');
      await click("Delete permanently");
      await p.locator(".dialog-actions").getByRole("button", { name: "Delete permanently", exact: true }).click();
      await p.locator('.listing button:has-text("Big.bin")').waitFor({ state: "detached" });
      await click("My files");
      console.log("Signed multipart upload, exact downloads after reload and fresh sign-in, and deletion verified");
    } else {
      await p.setInputFiles("[type=file]", {
        name: "Big.bin",
        mimeType: "application/octet-stream",
        buffer: Buffer.alloc(9 * 1024 * 1024, 73),
      });
      await click("Resume");
      await p.waitForSelector('.listing button:has-text("Big.bin")');
      await p.click('.listing button:has-text("Big.bin")');
      const [save] = await Promise.all([p.waitForEvent("download"), click("Download")]);
      const b = require("node:fs").readFileSync(await save.path());
      if (!b.equals(Buffer.alloc(9 * 1024 * 1024, 73))) throw Error("Corrupt download");
      console.log("Multipart resume and download verified");
      await click("Close ×");
    }
    const go = async (name) => {
      await p.locator(".app-rail").getByRole("link", { name, exact: true }).click();
      await p.waitForURL("**/" + name.toLowerCase() + "/**");
      await p.waitForFunction((name) => document.title === "prefill " + name, name);
      await p.waitForSelector(".library");
    };
    await go("Docs");
    await p.locator(".browser-new").click();
    await p.locator(".browser-new-menu").getByRole("button", { name: "Blank document" }).click();
    await p.getByRole("textbox", { name: "Title", exact: true }).waitFor();
    await p.getByRole("textbox", { name: "Title", exact: true }).fill("My project");
    await p.locator(".ProseMirror").fill("Testing the editor");
    await p.click('[title="Attach a file from Drive"]');
    await p.click('button:has-text("Data.txt")');
    await p.waitForSelector('.status:has-text("Saved")');
    if (process.env.SCREENSHOT_DIR) await p.screenshot({ path: process.env.SCREENSHOT_DIR + "/docs-page.png" });
    await click("File");
    const [docx] = await Promise.all([p.waitForEvent("download"), click("Word document (.docx)")]);
    if (!docx.suggestedFilename().endsWith(".docx")) throw Error("DOCX export failed");
    console.log("DOCX export verified");
    await click("Share");
    await p.waitForSelector("dialog .share-dialog");
    await click("Anyone with the link");
    await click("Create view-only link");
    await p.waitForSelector('dialog input[aria-label="Share link"]');
    const shareLink = await p.locator('dialog input[aria-label="Share link"]').inputValue();
    const anonContext = await browser.newContext();
    const anon = await anonContext.newPage();
    await anon.goto(shareLink);
    await anon.waitForSelector("article");
    if (!(await anon.innerText("article")).includes("Testing the editor")) throw Error("Shared document did not render");
    if ((await anon.locator(".ProseMirror").getAttribute("contenteditable")) !== "false") throw Error("Shared document is editable");
    if (!(await anon.locator(".view-badge").first().innerText()).toLowerCase().includes("view only")) throw Error("Missing view-only badge");
    const [sharedDocx] = await Promise.all([anon.waitForEvent("download"), anon.locator('button:has-text("Download DOCX")').click()]);
    if (!sharedDocx.suggestedFilename().endsWith(".docx")) throw Error("Shared DOCX download failed");
    await anonContext.close();
    await click("Close ×");
    console.log("view-only share link verified");
    await go("Sheets");
    await p.locator(".browser-new").click();
    await p.locator(".browser-new-menu").getByRole("button", { name: "Blank spreadsheet" }).click();
    await p.getByRole("textbox", { name: "Title", exact: true }).waitFor();
    await p.getByRole("textbox", { name: "Title", exact: true }).fill("Budget");
    await p.locator(".ic-worksheet-sheet-container").click({position: {x: 60, y: 40}});
    for (const value of ["4", "5", "=SUM(A1:A2)"]) {
      await p.keyboard.type(value);
      await p.keyboard.press("Enter");
    }
    await p.click('[title="Attach a file from Drive"]');
    await p.click('button:has-text("Data.txt")');
    await p.waitForSelector('.status:has-text("Saved")');
    await p.getByRole("button", { name: "Back to library" }).click();
    await p.locator('.listing a:has-text("Budget")').click();
    await click("File");
    const [csv] = await Promise.all([p.waitForEvent("download"), click("CSV (.csv)")]);
    const values = require("node:fs").readFileSync(await csv.path(), "utf8");
    if (values !== '"4"\r\n"5"\r\n"9"') throw Error("IronCalc save or formula failed");
    if (process.env.SCREENSHOT_DIR) await p.screenshot({ path: process.env.SCREENSHOT_DIR + "/sheets-page.png" });
    await go("Drive");
    const bulk = p.getByRole("region", { name: "Bulk actions" });
    const pair = ["Data.txt", "My project"];
    for (const layout of ["Grid", "List"]) {
      await p.getByTitle(layout + " view").click();
      await p.getByLabel("Star Data.txt", { exact: true }).click();
      await p.getByLabel("Unstar Data.txt", { exact: true }).waitFor();
      for (const action of ["Star", "Unstar"]) {
        for (const name of pair) await p.getByLabel("Select " + name, { exact: true }).check();
        await bulk.getByRole("button", { name: new RegExp("\\b" + action + "$") }).click();
        await bulk.waitFor({ state: "hidden" });
        const next = action === "Star" ? "Unstar " : "Star ";
        for (const name of pair) await p.getByLabel(next + name, { exact: true }).waitFor();
        await p.getByLabel("Star Budget", { exact: true }).waitFor();
      }
    }
    console.log("Mixed Drive selection starred and unstarred in both layouts");
    await p.click('.listing a:has-text("My project")');
    await p.waitForSelector(".ProseMirror");
    await p.locator(".ProseMirror").getByText("Testing the editor", {exact: true}).waitFor();
    await p.locator(".ProseMirror").getByText("Data.txt", {exact: true}).waitFor();
    await p.setViewportSize({ width: 375, height: 740 });
    if (process.env.SCREENSHOT_DIR) await p.screenshot({ path: process.env.SCREENSHOT_DIR + "/docs-phone.png" });
    await p.setViewportSize({ width: 1100, height: 750 });
    await go("Drive");
    const [archive] = await Promise.all([p.waitForEvent("download"), click("Export folder")]);
    const zip = require("node:fs").readFileSync(await archive.path());
    if (!zip.includes("My project.md") || !zip.includes("Sheet 1.csv") || !zip.includes("Testing the editor"))
      throw Error("Incomplete folder export");
    console.log("Folder export verified");
    await click("Attachments");
    await p.click('button:has-text("Data.txt")');
    await p.click(".fd-more-btn");
    await p.getByRole("menuitem", { name: "Move to Trash…", exact: true }).click();
    await click("Move to Trash");
    await click("Trash");
    await p.click('button:has-text("Data.txt")');
    await click("Restore");
    await click("My files");
    await p.click('button:has-text("Data.txt")');
    await click("Close ×");
    console.log("Trash and restore verified");
    await goLegacy("Tasks");
    async function goLegacy(name) {
      await p.locator(".app-rail").getByRole("link", { name, exact: true }).click();
      await p.waitForURL("**/" + name.toLowerCase() + "/**");
      await p.waitForFunction((name) => document.title === "prefill " + name, name);
      await p.waitForTimeout(850);
    }
    await p.keyboard.press("c");
    await p.getByPlaceholder("What needs doing?").fill("Sample task");
    await click("Add task");
    await click("Sample task");
    await click("Choose from Drive");
    const search = p.getByRole("textbox", { name: "Search files", exact: true });
    await search.fill("missing-sample-file");
    await p.getByText("No matching files", { exact: true }).waitFor();
    await p.getByRole("button", { name: "Clear search" }).press("Enter");
    if (!(await search.evaluate((el) => el.value === "" && el === document.activeElement)))
      throw Error("Clearing Drive search should empty and refocus the field");
    await p.click('button:has-text("Data.txt")');
    await p.waitForSelector('[aria-label="Remove Data.txt"]');
    await p.setInputFiles("input[type=file]", {
      name: "FromTask.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("source upload"),
    });
    await p.waitForSelector('[aria-label="Remove FromTask.txt"]');
    await p.waitForTimeout(850);
    await p.click('[aria-label="Remove FromTask.txt"]');
    await p.waitForTimeout(900);
    await p.keyboard.press("Escape");
    console.log("linked Drive file and detached task upload");
    await goLegacy("Notes");
    await p.keyboard.press("Alt+n");
    await p.click('[title="Insert a block, drawing, file or sticker"]');
    await click("Choose from Drive");
    await p.click('button:has-text("Data.txt")');
    await p.locator("[data-file]").first().waitFor();
    await p.getByText("Saved", { exact: true }).first().waitFor();
    await goLegacy("Journal");
    await click("+ New journal");
    await p.getByPlaceholder("Daily").fill("QA journal");
    await click("Create journal");
    await p.click('[aria-label="Insert"]');
    await click("Choose from Drive");
    await p.click('button:has-text("Data.txt")');
    await p.locator("[data-print]").first().waitFor();
    await p.locator('footer[data-save="saved"]').waitFor();
    await go("Drive");
    await p.waitForSelector('.listing button:has-text("FromTask.txt")');
    await click("Attachments");
    await p.click('.listing button:has-text("Data.txt")');
    if ((await p.locator('.listing button:has-text("Data.txt")').count()) !== 1) throw Error("Duplicate file");
    const links = p.locator("dialog .fd-usedin .fd-link");
    await links.nth(4).waitFor({ timeout: 15000 }).catch(() => {});
    console.log("Linked apps", await links.allTextContents());
    if ((await links.count()) < 5) throw Error("Missing links: " + (await links.allTextContents()).join(", "));
    console.log("legacy app attachments verified");
    console.log("All browser checks passed");
  } catch (e) {
    console.log(e.message, (await p.innerText("body")).slice(0, 350));
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
