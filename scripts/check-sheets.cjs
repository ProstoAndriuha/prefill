// Run against the disposable local preview with TEST_SHEETS_LOCAL=1.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

async function main() {
  if (process.env.TEST_SHEETS_LOCAL !== "1") throw Error("A disposable local preview is required.");
  const port = process.env.PREFILL_PREVIEW_PORT || "19405";
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) throw Error("Invalid preview port.");
  const origin = "http://127.0.0.1:" + port;
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN });
  const context = await browser.newContext({ viewport: { width: 1280, height: 850 }, acceptDownloads: true });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  const title = "Sheets regression " + Date.now();
  page.on("pageerror", error => errors.push(error.message));
  const button = name => page.getByRole("button", { name, exact: true });
  const menuItem = name => page.getByText(name, { exact: true });
  const existingEmail = process.env.PREFILL_SHEETS_TEST_EMAIL;
  const email = existingEmail || "sheets-qa-" + Date.now() + "@example.org";
  const password = existingEmail ? process.env.PREFILL_SHEETS_TEST_PASSWORD : "local-sheet-test-2026";
  if (!password) throw Error("A synthetic test account password is required.");
  try {
    if (existingEmail) {
      await page.goto(origin + "/drive/login");
      await page.fill("[name=email]", email);
      await page.fill("[name=password]", password);
      await button("Sign in").click();
    } else {
      await page.goto(origin + "/drive/signup");
      await page.fill("[name=email]", email);
      for (const field of ["new-password", "confirm-password"]) await page.fill("[name=" + field + "]", password);
      await button("Continue").click();
      await page.check("[type=checkbox]");
      await button("Create account").click();
    }
    await page.locator(".library").waitFor();
    await page.locator(".app-rail").getByRole("link", { name: "Sheets", exact: true }).click();
    await page.locator(".browser-new").click();
    await page.locator(".browser-new-menu").getByRole("button", { name: "Blank spreadsheet" }).click();
    await page.getByRole("textbox", { name: "Title", exact: true }).fill(title);
    const grid = page.locator(".ic-worksheet-sheet-container");
    await grid.click({ position: { x: 60, y: 40 } });
    for (const value of ["Amount", "4", "5", "=SUM(A2:A3)"]) {
      await page.keyboard.type(value);
      await page.keyboard.press("Enter");
    }

    // Select a range through Go To, then convert it to a table.
    await page.keyboard.press("Control+g");
    const reference = page.getByRole("textbox", { name: "Cell or range reference" });
    await reference.fill("A1:A4");
    await reference.press("Enter");
    await button("Table").click();
    await page.getByRole("dialog", { name: "Tables" }).waitFor();
    await page.getByRole("radio", { name: "Ocean" }).click();
    await button("Apply table").click();
    await page.keyboard.press("Control+g");
    await reference.fill("A2");
    await reference.press("Enter");
    await button("Bold").click();
    await page.waitForFunction(() => document.querySelector('[aria-label="Bold"]')?.getAttribute("aria-pressed") === "true");

    await button("Find & Replace").click();
    await page.getByRole("textbox", { name: "Find text" }).fill("Amount");
    await page.getByText("1 of 1", { exact: true }).waitFor();
    if (!(await page.getByRole("textbox", { name: "Replace with" }).isVisible())) await button("Replace…").click();
    await page.getByRole("textbox", { name: "Replace with" }).fill("Revenue");
    await button("Replace all").click();
    await button("Close Find").click();

    // Check the cell menu, submenus, keyboard dismissal and placement near the edge.
    const rect = await grid.boundingBox();
    assert.ok(rect);
    await page.mouse.click(rect.x + 60, rect.y + 40, { button: "right" });
    const menu = page.getByRole("menu", { name: "Cell context menu" });
    await menu.waitFor();
    await menu.getByRole("menuitem", { name: "Paste special" }).hover();
    await menuItem("Values only").waitFor();
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });
    await page.mouse.click(Math.min(rect.x + rect.width - 20, 1260), Math.min(rect.y + rect.height - 20, 830), { button: "right" });
    await menu.waitFor();
    const box = await menu.boundingBox();
    assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= 1280 && box.y + box.height <= 850, "Menu stays in viewport: " + JSON.stringify(box));
    await menu.getByRole("menuitem", { name: "Freeze" }).hover();
    await menuItem("Unfreeze all").waitFor();
    await page.keyboard.press("Escape");
    await page.mouse.click(rect.x + 60, rect.y + 40, { button: "right" });
    await menu.waitFor();
    await page.locator(".sheet-stats").click();
    await menu.waitFor({ state: "hidden" });
    await grid.click({ position: { x: 60, y: 40 } });
    await page.keyboard.press("Shift+F10");
    await menu.waitFor();
    await page.waitForFunction(() => document.activeElement?.textContent?.includes("Cut") && document.activeElement?.getAttribute("role") === "menuitem");
    await page.keyboard.press("ArrowDown");
    await page.waitForFunction(() => document.activeElement?.textContent?.includes("Copy") && document.activeElement?.getAttribute("role") === "menuitem");
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });
    await page.waitForFunction(() => !!document.activeElement?.closest(".ic-workbook-container"));

    // A short desktop viewport must keep both the menu and its submenus usable.
    await page.setViewportSize({ width: 1280, height: 600 });
    const shortGrid = await grid.boundingBox();
    assert.ok(shortGrid);
    await page.mouse.click(shortGrid.x + 60, shortGrid.y + 40, { button: "right" });
    await menu.waitFor();
    const shortBox = await menu.boundingBox();
    assert.ok(shortBox && shortBox.y >= 0 && shortBox.y + shortBox.height <= 600, "Short menu fits viewport");
    await menu.getByRole("menuitem", { name: "Paste special" }).hover();
    const submenu = menu.locator(".sheet-ctx-submenu");
    await submenu.waitFor();
    const subBox = await submenu.boundingBox();
    assert.ok(subBox && subBox.x >= 0 && subBox.y >= 0 && subBox.x + subBox.width <= 1280 && subBox.y + subBox.height <= 600, "Submenu fits viewport");
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });
    await page.setViewportSize({ width: 1280, height: 850 });
    await page.locator('.status:has-text("Saved")').waitFor();
    await page.getByRole("button", { name: "Back to library" }).click();
    await page.locator(".listing a").filter({ hasText: title }).click();
    await grid.waitFor();
    await button("File").click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("menuitem", { name: "CSV (.csv)" }).click(),
    ]);
    const csv = await fs.readFile(await download.path(), "utf8");
    assert.match(csv, /Revenue/);
    assert.match(csv, /"9"/);

    // Mobile uses the formatting sheet instead of the desktop toolbar.
    await page.setViewportSize({ width: 320, height: 568 });
    await page.locator(".sheet-bottom-panel").waitFor();
    assert.ok(await page.locator(".mast").evaluate(el => el.scrollWidth <= el.clientWidth), "Mobile mast fits viewport");
    await page.getByRole("button", { name: /Format/ }).first().click();
    const formatting = page.getByRole("group", { name: "Formatting" });
    await formatting.waitFor();
    await formatting.getByRole("button", { name: "Bold", exact: true }).click();
    await page.getByRole("button", { name: /Done/ }).first().click();
    assert.deepEqual(errors, []);
    console.log("Sheets desktop and mobile regression checks passed.");
  } catch (error) {
    console.error("Sheets check failed at", page.url(), "page errors", errors, "visible text", (await page.locator("body").innerText()).slice(0, 1500));
    throw error;
  } finally {
    await context.close();
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
