# Prefill Books delivery checklist

[Product plan and screen matrix](plan.md). Paths below use W for `prefill-web/src` and S for `prefill-notes/apps/notes-web/src`. New reader modules live under S/suite/books. Each row includes the prerequisite, likely files, observable outcome and check. S means one or two files and M means three to five. At each checkpoint run focused tests, `pnpm build` and a manual review before expanding scope.

## Implementation review

Books is integrated at `/books/`. Checked rows have focused local coverage. An open row can mean a feature is implemented but its full verification is outstanding.

- The production build, 189 unit tests, seven startup checks, browser smoke suite and eight emulated touch layouts per product passed locally. No production accounts or deployments were used.
- Run `node scripts/check-books.cjs` on the disposable test stack with the same Playwright and Chrome environment as `scripts/check-web.cjs`. The test covers both formats, annotation, layout, PDF export, handoff and reopen. Run `node scripts/books-gallery.cjs`, then `BOOKS_EXTRA=1 node scripts/books-gallery.cjs`, then `node scripts/books-contact-sheet.cjs` to reproduce the screenshot gallery. These scripts generate local test accounts, original sample files and a local test sharing link. The gallery uses `SCREENSHOT_DIR` or `../previews/prefill-books-release`.
- The source remains in Drive. Each source has one encrypted reading record with mark IDs and deletion markers. Both original-file downloads and anonymous share downloads matched the uploaded EPUB byte for byte. A second signed-in browser saw edits made offline. The offline test reloads the app without a connection and unlocks downloaded content with a password. Signing out removed offline access.
- The renderer supports DRM-free EPUBs. It applies a subset of publisher CSS and disables scripts and remote resources. Fixed page layout, right-to-left progression, vertical writing, footnotes, tables, spread and reflow were exercised with generated fixtures. EPUB anchors record spine and character positions, CFI endpoints and surrounding text. Cross-reader CFI interoperability and unusual publications still need review.
- The PDF test covers an 80-page fixture including a scan, zoom, rotation, region and pin creation, lasso group transforms, history, previews and comment exclusions. It asserts a bounded number of live canvases after jumping to the end. It does not measure peak device memory.
- Remaining release checks include hardware stylus and touch interaction, VoiceOver, NVDA, extreme browser zoom, low-memory performance, broad publisher compatibility, live edition replacement, revoked sources and permanent deletion. Conflict resolution and edition matching have unit coverage. The local device simulations and sample files cannot establish compatibility with every book or device.

## 1. Drive round trip

- [x] **01 · Prototype study views** (none, S, design frames). Walk through highlighting a passage and typing a note at 320 and 1440 px. Verify the keyboard leaves Done and the quote reachable.
- [x] **02 · Reader data contract** (none, M, S/suite/storage.ts, share.ts, books/records.ts and tests). Write and reopen encrypted private state for an existing file. Check catalog, shared snapshot and original download omit all private fields. Verify quota delta with a test account.
- [x] **03 · Product entry** (02, M, W/product.ts, main.tsx, AppSwitcher.tsx, products, S/Product.tsx). Open Books via switcher and direct link using Drive identity. Test locked and unlocked navigation.
- [x] **04 · Release routes** (03, M, scripts/build-web.mjs, manifest and routing config). Verify built assets, refresh and sign-in return at a nested Books URL in preview.
- [x] **05 · Open in Books** (03, M, S/suite/Suite.tsx, storage.ts, books/library.ts and tests). Classify PDF and EPUB, add a reference and reveal it in Drive's Books filter. Open twice and move the file. Verify one library entry and unchanged file bytes.
- [x] **06 · Upload** (05, M, S/DrivePicker.tsx, books/Import.tsx, library.ts and tests). Upload to a chosen folder, cancel and retry. Simulate duplicate, quota and indexing failure. Confirm no extra upload on retry.

**Checkpoint** — [x] Switch apps, refresh and locate the same file under the same account. Compare original downloads and inspect sharing as a second user.

## 2. Reading

- [x] **07 · Library** (01, 05, M, books/Library.tsx, library.ts, books.css and tests). Exercise empty state, grid, rows, sorting, search, collections and Resume. Verify long titles, missing covers and 200% text.
- [x] **08 · Reader shell** (07, M, books/Reader.tsx, Panels.tsx, books.css and tests). Pin, collapse and reopen panels across the screen matrix. Check focus, safe areas and control visibility during rotation.
- [ ] **09 · PDF** (08, M, S/screens/PdfReader.tsx, S/notes/pdfjs.ts, books/Pdf.tsx and tests). Render selectable and scanned pages, fit, rotate and zoom. Confirm existing Notes marks still align and long files release offscreen canvases.
- [x] **10 · EPUB validation** (02, M, books/epub.ts, fixture tests, package manifest and lockfile). Choose a renderer after testing reflow, fixed layout, RTL, malformed archives and blocked remote content. Record limitations.
- [x] **11 · EPUB reading** (08, 10, M, books/Epub.tsx, Appearance.tsx, books.css and tests). Change type, theme, spacing, page mode and spread. Verify chapter position, figures, tables and footnotes.
- [ ] **12 · Navigation** (09, 11, M, books/Contents.tsx, Find.tsx, locations.ts and tests). Jump by outline, page, search and scrubber. Verify Back restores the prior passage and preview leaves progress alone.
- [ ] **13 · Resume** (12, M, books/progress.ts, Reader.tsx, Library.tsx and tests). Reopen from Drive on a second device after resizing. Test intentional rereading and conflicting positions.

**Checkpoint** — [ ] Complete the opening scenario in both formats through resume. Check portrait, landscape and split view with real content.

## 3. Markup and review

- [x] **14 · Anchors** (12, M, books/anchors.ts, records.ts and tests). Round-trip multi-segment ranges, page pins and named bookmarks. Verify repeated quotes, rotation and reflow.
- [ ] **15 · Selection** (14, M, books/Selection.tsx, Marks.tsx, books.css and tests). Highlight, underline, strike, recolor, resize and undo on overlapping passages. Check mouse, native touch handles and keyboard.
- [x] **16 · Notes** (15, M, books/NoteEditor.tsx, Margin.tsx, drafts.ts and tests). Add passage, page, chapter and book notes with tags. Interrupt typing, reopen and verify draft recovery and focus return.
- [x] **17 · Drawing** (14, M, books/Ink.tsx, geometry.ts, Sketch.tsx and tests). Test pen, marker, eraser, undo and finger pan. Zoom fixed pages and resize EPUB sketches without drift.
- [x] **18 · Regions and shapes** (17, M, books/Shapes.tsx, geometry.ts, DrawTools.tsx and tests). Create and move boxes, arrows, text and region highlights. Verify lasso, resize and keyboard alternatives on a scan.
- [x] **19 · Notebook** (16, 18, M, books/Notebook.tsx, search.ts, Reader.tsx and tests). Filter by tag, location, type and color, jump and return. Verify filters survive navigation and all mark types have accessible labels.
- [x] **20 · Export** (19, M, books/Export.tsx, export.ts, pdf-copy.ts and tests). Inspect Markdown, JSON and annotated PDF copies. Verify exclusions, citations, note appendix and untouched originals.

**Checkpoint** — [x] Complete the cross-browser release scenario. Inspect mark placement after rotation, theme changes and reopening. Confirm private comments stay out of original shares.

## 4. Recovery and release

- [x] **21 · Offline** (13, 16, M, books/cache.ts, sync.ts, Library.tsx and tests). Download, disconnect, edit, reconnect and remove download. Verify queued changes, conflict recovery, no resurrected deletions and cleanup on logout.
- [ ] **22 · Lifecycle** (21, M, books/library.ts, records.ts, S/suite/trash.ts and tests). Exercise remove, re-add, trash, restore, revoke and permanent deletion. Verify state retention and cleanup against the plan.
- [ ] **23 · Replacement** (22, M, books/anchors.ts, Notebook.tsx and tests). Replace a book with an edited edition. Verify uncertain matches require manual relinking and preserve the quote.
- [ ] **24 · Release checks** (04, 06, 20, 23, M, scripts/check-suite.mjs, reader browser tests and fixtures). Run the plan's screen and input matrix. Measure first page, peak memory and page turns on a low-memory device. Confirm other apps avoid loading the reader bundle.

**Checkpoint** — [ ] Run `pnpm test`, `pnpm build` and `pnpm test:browser` with the local test stack. Run `pnpm test:api` if storage service changes were needed. Review accessibility, recovery and sharing results before release.
