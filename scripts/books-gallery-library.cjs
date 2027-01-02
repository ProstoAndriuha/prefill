module.exports = async function library({ p, l, click, text, close, size, shot, upload, wait, idle, novel, paper }) {
    await shot("Empty library");
    await size(390, 844);
    await shot("Empty library");
    await click("Switch apps");
    await shot("App switcher");
    await click("Close app menu");
    await click("Browse library");
    await shot("Browse library");
    await close();
    await size(1440, 900);
    await text("＋ Add book");
    await shot("Import from Drive");
    await close();
    const pdf = await paper(),
      book = novel("Tide Lines");
    await upload([
      pdf,
      novel("Field Plates", { fixed: true }),
      novel("River Notes", { rtl: true }),
      novel("The Salt Marsh"),
      novel("A Natural History of Islands"),
      novel("Along the North Shore"),
      novel("Weather at Sea"),
      book,
    ]);
    await wait('[aria-label="Options for Tide Lines"]');
    await idle();
    await shot("Cover grid");
    await click("List view");
    await shot("List with formats");
    await click("Grid view");
    await l('[aria-label="Search books"]').fill("islands");
    await shot("Search results");
    await l('[aria-label="Search books"]').fill("unknown");
    await shot("No matching books");
    await l('[aria-label="Search books"]').fill("");
    await click("Options for Tide Lines");
    await p.getByLabel("Collections (comma separated)").fill("Field studies, Favorites");
    await shot("Book details and collections");
    await click("Download to device");
    await l("dialog[open]").waitFor({ state: "hidden" });
    await click("Field studies");
    await shot("Collection");
    await click("Library");
    await click("Options for Weather at Sea");
    await click("Mark finished");
    await click("Finished");
    await shot("Finished books");
    await click("Library");
    await click("Settings");
    await shot("Settings");
    await close();
    return book;
};
