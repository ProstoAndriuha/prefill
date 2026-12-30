import assert from "node:assert/strict";
import test from "node:test";
import type { Item } from "../storage.ts";
import { initial, type Reading } from "./model.ts";
import {
  describeBookStatus,
  filterLibraryBooks,
  pickContinueReading,
  type BookFormatFilter,
} from "./library-filter.ts";

function makeBookItem(
  id: string,
  name: string,
  mime: string,
): Item {
  return {
    id,
    source: "drive",
    version: 1,
    data: {
      type: "file",
      name,
      mime,
      size: 1024,
      parent: null,
      created: 1,
      updated: 1,
    },
  } as unknown as Item;
}

test("filters mixed PDF and EPUB library including renamed books and Continue reading", () => {
  const pdfManual = makeBookItem("1", "manual.pdf", "application/pdf");
  const renamedEpub = makeBookItem("2", "archive-file", "application/epub+zip");
  const pdfGuide = makeBookItem("3", "guide.pdf", "application/pdf");
  const members = [pdfManual, renamedEpub, pdfGuide];

  const readings = new Map<string, Reading>([
    ["1", { ...initial("drive/1"), title: "Systems Manual", author: "Ada", opened: 300, total: 120, collections: "#work" }],
    ["2", { ...initial("drive/2"), title: "Renamed Novel", author: "Bram", opened: 200, total: 80, collections: "#fiction" }],
    ["3", { ...initial("drive/3"), title: "Field Guide", author: "Clara", opened: 100, total: 50, finished: true, collections: "#work" }],
  ]);
  const getReading = (i: Item) => readings.get(i.id)!;

  const libraryView = { kind: "builtin", name: "Library" } as const;
  // Default All formats shows all 3 and Continue reading picks most recent unfinished (PDF)
  const all = filterLibraryBooks(members, getReading, {
    query: "",
    view: libraryView,
    bookFormat: "",
    sort: "Recent",
  });
  assert.deepEqual(all.map((i) => i.id), ["1", "2", "3"]);
  assert.equal(pickContinueReading(all, getReading, { view: libraryView, query: "", sort: "Recent" })?.id, "1");

  // EPUB filter finds renamed EPUB via MIME helper and updates Continue reading to the EPUB
  const epubs = filterLibraryBooks(members, getReading, {
    query: "",
    view: libraryView,
    bookFormat: "EPUB",
    sort: "Recent",
  });
  assert.deepEqual(epubs.map((i) => i.id), ["2"]);
  assert.equal(pickContinueReading(epubs, getReading, { view: libraryView, query: "", sort: "Recent" })?.id, "2");

  // PDF filter combines with shelf and sort order
  const workPdfs = filterLibraryBooks(members, getReading, {
    query: "",
    view: { kind: "collection", name: "#work" },
    bookFormat: "PDF",
    sort: "Title",
  });
  assert.deepEqual(workPdfs.map((i) => i.id), ["3", "1"]);

  // Reading progress sort works with format filter (finished 100% first)
  const byProgress = filterLibraryBooks(members, getReading, {
    query: "",
    view: libraryView,
    bookFormat: "PDF",
    sort: "Reading progress",
  });
  assert.deepEqual(byProgress.map((i) => i.id), ["3", "1"]);
});

test("clearing format filter preserves search text when no books match", () => {
  const pdfManual = makeBookItem("1", "manual.pdf", "application/pdf");
  const epubNovel = makeBookItem("2", "novel.epub", "application/epub+zip");
  const members = [pdfManual, epubNovel];
  const readings = new Map<string, Reading>([
    ["1", { ...initial("drive/1"), title: "Rust Manual", author: "Ada", opened: 200, total: 100 }],
    ["2", { ...initial("drive/2"), title: "Space Novel", author: "Bram", opened: 100, total: 100 }],
  ]);
  const getReading = (i: Item) => readings.get(i.id)!;

  let query = "Rust";
  let bookFormat: BookFormatFilter = "EPUB";

  const none = filterLibraryBooks(members, getReading, {
    query,
    view: { kind: "builtin", name: "Library" },
    bookFormat,
    sort: "Recent",
  });
  assert.equal(none.length, 0);

  // Clearing only format filter preserves query and reveals the PDF match
  bookFormat = "";
  const afterClear = filterLibraryBooks(members, getReading, {
    query,
    view: { kind: "builtin", name: "Library" },
    bookFormat,
    sort: "Recent",
  });
  assert.equal(query, "Rust");
  assert.deepEqual(afterClear.map((i) => i.id), ["1"]);
});

test("describeBookStatus reflects downloaded state while keeping progress and Finished labels", () => {
  const downloadedBook = makeBookItem("1", "offline.epub", "application/epub+zip");
  const cloudBook = makeBookItem("2", "cloud.pdf", "application/pdf");
  const finishedBook = makeBookItem("3", "done.pdf", "application/pdf");
  const downloads = new Set<string>(["drive/1", "drive/3"]);

  const inProgressReading: Reading = { ...initial("drive/1"), page: 2, total: 10 };
  const unreadReading: Reading = { ...initial("drive/2"), total: 0 };
  const finishedReading: Reading = { ...initial("drive/3"), finished: true, total: 10 };

  assert.deepEqual(describeBookStatus(downloadedBook, inProgressReading, downloads, "drive/1"), {
    statusLabel: "20% read",
    downloaded: true,
  });
  assert.deepEqual(describeBookStatus(cloudBook, unreadReading, downloads, "drive/2"), {
    statusLabel: "PDF",
    downloaded: false,
  });
  assert.deepEqual(describeBookStatus(finishedBook, finishedReading, downloads, "drive/3"), {
    statusLabel: "Finished",
    downloaded: true,
  });

  // Removing download updates indicator while preserving reading progress
  downloads.delete("drive/1");
  assert.deepEqual(describeBookStatus(downloadedBook, inProgressReading, downloads, "drive/1"), {
    statusLabel: "20% read",
    downloaded: false,
  });
});

test("sorts books without an author last and breaks ties by title when sorting by Author", () => {
  const members = [
    makeBookItem("1", "zebra.pdf", "application/pdf"),
    makeBookItem("2", "beta.pdf", "application/pdf"),
    makeBookItem("3", "alpha.pdf", "application/pdf"),
    makeBookItem("4", "whitespace.pdf", "application/pdf"),
    makeBookItem("5", "missing.pdf", "application/pdf"),
    makeBookItem("6", "empty.pdf", "application/pdf"),
  ];
  const readings = new Map<string, Reading>([
    ["1", { ...initial("drive/1"), title: "Zebra Notes", author: "  Zoe  " }],
    ["2", { ...initial("drive/2"), title: "Beta Notes", author: "Ada" }],
    ["3", { ...initial("drive/3"), title: "Alpha Notes", author: "Ada" }],
    ["4", { ...initial("drive/4"), title: "Gamma", author: "   " }],
    ["5", { ...initial("drive/5"), title: "Alpha" }],
    ["6", { ...initial("drive/6"), title: "Beta", author: "" }],
  ]);

  const sorted = filterLibraryBooks(members, (i) => readings.get(i.id)!, {
    query: "",
    view: { kind: "builtin", name: "Library" },
    bookFormat: "",
    sort: "Author",
  });
  assert.deepEqual(sorted.map((i) => i.id), ["3", "2", "1", "5", "6", "4"]);
});
