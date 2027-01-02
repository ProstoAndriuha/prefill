module.exports = async function reader({ p, l, click, close, back, open, wait, idle, shot, select, size, note }) {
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
    return url;
};
