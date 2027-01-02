// Local-only editor persistence exercise against the disposable suite preview.
const assert = require("node:assert/strict");
const previewPort = Number(process.env.PREFILL_PREVIEW_PORT || 19405);
if (!Number.isInteger(previewPort) || previewPort < 1 || previewPort > 65535) {
  throw Error("PREFILL_PREVIEW_PORT must be a valid local port");
}
const fs = require("node:fs");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const origin = "http://127.0.0.1:" + previewPort;
const password = "example-qa-test-2026";

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(30000);
    const button = (name) => page.getByRole("button", { name, exact: true });
    const title = async (name) => {
      await page.waitForFunction((n) => document.title === "prefill " + n, name);
      await page.locator(".library").waitFor();
    };
    const go = async (name) => {
      await page.locator(".app-rail").getByRole("link", { name, exact: true }).click();
      await title(name);
    };
    const create = async (name) => {
      await page.locator(".browser-new").click();
      await page.locator(".browser-new-menu").getByRole("button", { name, exact: true }).click();
      await page.getByRole("textbox", { name: "Title", exact: true }).waitFor();
    };
    const saved = () => page.locator('.status:has-text("Saved")').waitFor();
    const reopen = async (name) => {
      await page.getByRole("button", { name: "Back to library" }).click();
      await page.locator(".library").waitFor();
      await page.reload();
      await page.locator(".library, [name=password]").first().waitFor();
      if (await page.locator("[name=password]").isVisible()) {
        await page.fill("[name=password]", password);
        await button("Unlock").click();
      }
      await page.locator(".library").waitFor();
      await page.locator(".listing a").filter({ hasText: name }).first().click();
      await page.getByRole("textbox", { name: "Title", exact: true }).waitFor();
    };
    await page.goto(origin + "/drive/signup");
    await page.fill("[name=email]", "editors" + Date.now() + "@example.org");
    for (const name of ["new-password", "confirm-password"]) await page.fill("[name=" + name + "]", password);
    await page.getByText("Continue", { exact: true }).first().click();
    await page.check("[type=checkbox]");
    await page.getByText("Create account", { exact: true }).first().click();
    await title("Drive");
    await go("Docs");
    await create("Blank document");
    await page.getByRole("textbox", { name: "Title", exact: true }).fill("Editor persistence document");
    await page.locator(".ProseMirror").fill("Testing editor persistence");
    await saved();
    await reopen("Editor persistence document");
    assert.match(await page.locator(".ProseMirror").innerText(), /Testing editor persistence/);
    console.log("Docs creation, editing, save and reload verified");
    await go("Sheets");
    await create("Blank spreadsheet");
    await page.getByRole("textbox", { name: "Title", exact: true }).fill("Editor persistence workbook");
    await page.locator(".ic-worksheet-sheet-container").click({ position: { x: 60, y: 40 } });
    for (const value of ["4", "5", "=SUM(A1:A2)"]) {
      await page.keyboard.type(value);
      await page.keyboard.press("Enter");
    }
    await saved();
    await reopen("Editor persistence workbook");
    await page.getByText("File", { exact: true }).first().click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByText("CSV (.csv)", { exact: true }).first().click(),
    ]);
    assert.equal(fs.readFileSync(await download.path(), "utf8"), '"4"\r\n"5"\r\n"9"');
    console.log("Sheets creation, formula, save and reload verified");
    await go("Drive");
    console.log("Drive navigation verified");
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
