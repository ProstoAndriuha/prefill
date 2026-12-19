// Run with node tests/search.mjs. Set PLAYWRIGHT_MODULE and CHROMIUM_BIN if needed.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright");
const server = await createServer({
  root: fileURLToPath(new URL("../", import.meta.url)),
  server: { host: "127.0.0.1", port: 15182, hmr: false },
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN || undefined });
  for (const width of [1280, 390, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(8000);
    await page.goto(server.resolvedUrls.local[0] + "tests/search.html");
    const query = page.getByRole("combobox");
    const active = page.getByRole("option", { selected: true });
    const chip = name => page.getByRole("button", { name, exact: true }).click();
    const from = page.getByLabel("From date");
    const through = page.getByLabel("Through date");
    const expected = [];
    async function enter(day) {
      if (day) {
        assert.equal(await active.getAttribute("id"), "sr-0");
        assert.match(await active.innerText(), new RegExp("banana " + day));
        expected.push(["Alpha", "2026-10-0" + day]);
      } else {
        assert.equal(await page.getByRole("option").count(), 0);
        assert.equal(await query.getAttribute("aria-activedescendant"), null);
      }
      await query.press("Enter");
      assert.deepEqual(await page.evaluate(() => window.actions), expected);
    }
    await query.waitFor();
    assert.match(await active.innerText(), /Capture a note/);
    await chip("Empty");
    await enter(null);
    await query.fill("today");
    await enter(null);
    await query.fill("");
    await chip("Alpha");
    await enter(5);
    await chip("Any journal");
    await query.fill("banana");
    for (const change of [() => chip("Alpha"), () => from.fill("2026-10-02"), () => through.fill("2026-10-04")]) {
      await query.press("ArrowDown");
      await query.press("ArrowDown");
      assert.equal(await active.getAttribute("id"), "sr-2");
      await change();
      assert.equal(await query.inputValue(), "banana");
      await enter(await through.inputValue() ? 4 : 5);
    }
    await chip("Starred");
    await enter(3);
    await chip("Empty");
    await enter(null);
    await chip("Alpha");
    await enter(3);
    assert.equal(await from.inputValue(), "2026-10-02");
    assert.equal(await through.inputValue(), "2026-10-04");
    await chip("Recent");
    await chip("Any journal");
    await query.fill("today");
    await enter(null);
    await from.fill("");
    await enter(null);
    await through.fill("");
    assert.match(await active.innerText(), /Go to/);
    await query.press("Enter");
    assert.deepEqual(await page.evaluate(() => window.actions), [...expected, ["goto", "2026-10-05"]]);
    assert.deepEqual(errors, []);
    await page.close();
    console.log("Journal search passed at", width);
  }
} finally {
  await browser?.close();
  await server.close();
}
