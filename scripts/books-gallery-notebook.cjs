const assert = require("node:assert/strict");
const fs = require("node:fs");
module.exports = async function notebook({ p, l, click, close, back, idle, shot, size, text, wait, open, assert, fs, note }) {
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
};
