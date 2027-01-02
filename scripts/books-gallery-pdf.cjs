const assert = require("node:assert/strict");
const fs = require("node:fs");
module.exports = async function pdfReader({ p, l, click, close, back, idle, shot, text, wait, open, stroke, assert, fs, note }) {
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
};
