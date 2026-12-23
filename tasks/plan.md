# Prefill Books

Proposed product and interaction plan · [Delivery checklist](todo.md)

Someone starts a PDF on a laptop, highlights a paragraph on a phone, then opens the same file from Drive on a tablet. Books should land on that paragraph, with their note beside it. That round trip is the release test.

## The three places people work

**Library** opens at `/books/` from the app switcher. Lead with the last book, chapter or page, and a single Resume action. Follow with a compact cover grid or sortable list. Hide Resume until there is progress. Avoid repeating the same title in a second recent strip. The whole book row opens it. Its menu contains Book details, Add to collection, Mark finished, Show in Drive and Remove from library.

- Use the suite rail for Library, Reading, Finished, Notebook and user collections. Keep search, sort and Add book in the header. Search title, author and filename locally. Use title and author on a plain spine when artwork is missing. List view adds format, progress and last opened as room allows.
- Empty library shows **Choose from Drive** and **Upload PDF or EPUB**. Allow drop on desktop and multi-select with per-file progress, cancel and retry. Show a book as soon as it is readable. Extract covers and metadata in the background. A missing author should never block reading.
- Drive keeps folders and filenames. Collections can overlap and never move files. A corrected display title belongs to Books. Keep storage, account, theme and sync controls in familiar suite locations.

**Reader** opens at an opaque book link. Show controls on entry. Fade them after reading starts, keeping the page stable. A center tap, pointer at the edge, Tab or Escape reveals them. Never hide controls during keyboard focus, selection, drawing or note entry. Remember layout per book and device. Sync the passage across devices.

**Notebook** gathers marks across the library. Inside a book, open the same view scoped to that title. Default to reading order within a book and most recent across books. Search quoted text, notes and tags. Filter by book, chapter, mark type, color and tag. Group by chapter or PDF page. Each entry shows the passage or region thumbnail, reader comment and location. Activate it to jump and briefly outline the source. Back returns to the same filters and scroll position.

## Screen layouts

Use available container width after suite navigation, browser zoom and split view. These are starting dimensions for testing. Collapse a panel before it squeezes the reading column.

```text
Wide · studying a PDF
‹ Library    Coastal surveys                 Find   Layout   Bookmark   Notebook
────────────────────────────────────────────────────────────────────────────────
Pages  Outline       │         42  Estuaries                 │ Notebook       ×
                     │                                       │ Filter marks
 41  Introduction    │    A tidal channel shifts with        │
 42  Estuaries       │    each change in discharge.      1   │ 1   p. 42
 43  Observations    │                                       │ Compare with the
                     │       [ cross section ]               │ spring survey.
                     │                                       │
                     │         42 / 180   Fit width          │ + Add note

Compact · reading an EPUB         Compact · writing on the same passage
‹   Coastal surveys    ☆  •••     ‹   Coastal surveys           •••
                                  A tidal channel shifts with
    Estuaries                     each change in discharge.   1
                                  ─────────────────────────────────
    A tidal channel shifts        Note · Estuaries             Done
    with each change in           “A tidal channel shifts…”
    discharge.                    Compare with the spring survey.|
                                  Saved on device
                                  ─────────────────────────────────
Contents   Ch. 3 · 24%   Notes    [        system keyboard        ]
```

| Available space | Library | Reading and study |
| --- | --- | --- |
| 320–599 px | Two covers if each fits at 132 px, otherwise rows. Navigation drawer. | One page. Back, bookmark and More above. Contents, progress and Notes below. Use a bottom sheet for one task at a time. |
| 600–959 px | Collapsible navigation, fluid grid or list. | One overlay panel with a dismissible scrim. Dock it only if 480 px remains. Put pen tools on the preferred hand side. |
| 960–1279 px | Suite sidebar and flexible content. | Dock either Contents or Notebook. Switching preserves each panel's state. Offer a spread only when two readable pages fit. |
| 1280 px and up | Resizable sidebar, cap cover size and add columns. | Optional 232 px outline and 320 px notebook. Default to a centered page. Extra space becomes margins or an optional spread. |
| Short landscape or open keyboard | Compact header, scrollable menus. | Move bottom actions to the side or More. Keep the selection, caret and Done visible above the keyboard. Allow full-screen editing with a collapsible quote. |

Honor safe areas, fold hinges where exposed and dynamic viewport height. On rotation, resize or docking, preserve the first visible passage and pending selection. Restore a hidden panel on expansion only if the user had pinned it. A spread falls back to one page before reducing type size. No horizontal app scrolling. A zoomed fixed page can pan within its viewport.

### Visual language

Use the existing suite paper #f7f6f2, side #efede7, ink #0b0b0b, muted #5c5952, hairline #d6d3cb and accent #6965db through theme variables. Use Geist for 14 px controls, Geist Mono for page numbers and Georgia at 19 px with 1.6 line spacing and a 64ch target for reflowable prose. Respect publisher styling when selected. Reuse pixel artwork for the Books icon, flat sidebars, hairline separators and suite focus rings. Let covers supply most library color.

The signature detail is a **numbered margin mark**. A note adds a small number beside its line, paired with the same number in Notebook. Stack overlapping marks into one count that opens a chooser. On narrow screens reserve a slim gutter or show the number on the active selection. Keep a full-size hit area clear of text. Numbers follow reading order and never serve as record IDs. A plain highlight stays quiet.

## Reading controls

| | PDF | EPUB |
| --- | --- | --- |
| Navigate | Thumbnails, outline, page labels and physical page number, internal links, find with snippets | Nested contents, chapter and book progress, footnote popover with return, find across chapters |
| Layout | Continuous, single page, two-page with cover offset, fit page or width, zoom, rotate and crop margins | Scroll, paged or spread, publisher or reader fonts, size, weight, spacing, margins, alignment and hyphenation |
| Special cases | Scans keep region selection, ink and pins. Explain when no searchable text exists. | Fixed layouts use page tools. Respect RTL progression and vertical writing. Expand figures and wide tables separately. |

Offer system, light, sepia and dark reading surfaces with a live preview and Reset. Keep original PDF colors by default in dark UI. Make page dimming optional. Preview a destination while scrubbing and jump on release. Provide Back to previous location after a jump. A search preview never updates saved progress. A deliberate reread can move progress backward.

Tap outer edges or swipe in paged mode. Use normal scrolling in continuous mode. Links, selection handles, zoomed panning and pen strokes take precedence over turns. Support arrow keys, Page Up/Down, Home/End, keyboard find and a discoverable shortcut list. Ignore reading shortcuts in editors. Give all gestures a button equivalent.

## Annotation workflow

1. Drag or long-press text. Show **Highlight · Note · Copy · More** near the selection, clear of handles. Flip above or below, then dock on very small screens. Keep the range alive when opening the keyboard. Highlight uses the last chosen color in one tap with Undo. More contains underline, strikethrough, wavy underline, tags and link to passage.
2. Tap a mark to edit its range, color, style, comment or tags, copy the quote with source, or delete with Undo. Support overlaps through a chooser. A range across pages or chapters produces one notebook entry with multiple segments. Keep comments when changing styles or removing just the highlight.
3. Allow named bookmarks, standalone chapter or page notes and a book-wide note. Autosave drafts locally, show pending sync or retry, and restore interrupted drafts. Closing a sheet returns focus to the passage. Discard is explicit.
4. For PDF and fixed EPUB support page pins, rectangular highlights, text boxes, freehand pen, translucent marker, arrows, lines, rectangles, ellipses, lasso move/resize, eraser, width, color and undo/redo. Pen mode gives the stylus ink and fingers pan where distinguishable. Offer explicit finger drawing. Keep a visible Done action. For reflowable EPUB attach sketches to a passage in a resizable note canvas so drawings survive type changes.
5. Export selected entries or a whole notebook as Markdown and structured JSON with citation, location, tag and return link. Preview included quotes and private comments. Offer an explicit annotated PDF copy for fixed PDF pages with a preview of flattened marks and a note appendix. Keep Download original unchanged. Later add Send to Prefill Notes with backlinks, OCR and collaborative review.

Use named colors, patterns and accessible labels for each mark. Provide a keyboard route from native selection to Add note and a non-drawing alternative for region notes. Support visible focus, 44 px touch targets, reduced motion, high contrast, screen reader headings, logical text order and focus return. Expose an accessible mark list even for scans. Explain source accessibility limits.

## One file in Drive

| Action | Expected result |
| --- | --- |
| Upload in Books | Use Drive's existing encrypted upload, file limit and pooled account quota. Default to a visible Books folder, allow another destination. Show the file in Drive immediately after commit. Retry indexing without uploading again. |
| Open from Drive | Keep Quick preview. Add Open in Books to PDF and EPUB rows, menus and previews, plus a Books filter for library members. First open adds a reference in place. Choosing the same item twice resumes it. |
| Reimport | Detect likely duplicates locally and offer Open existing or Keep both. Distinct editions stay independent. No silent merge by filename. |
| Rename, move or copy | Stable source and item ID survive moves and renames. A copy has a new identity and starts without private marks. |
| Remove from library | Hide membership, retain progress and marks for re-add. Offer a separate confirmed Clear reading data action. |
| Trash in Drive | Hide from active shelves, offer Restore in Drive and restore marks with the file. Permanent deletion removes associated private state and cached bytes. Warn before permanent loss. |
| Share or revoke | Original sharing excludes reading data. Use a separate explicit export for marks. For referenced attachments from other apps, honor source access and disable unsupported operations. Revocation drops cached content and blocks reopening. |
| Quota reached | Show required space and Manage storage. Allow reading downloaded files. Preserve unsynced work locally with Retry and Export. Never show a false Saved status. |

### Implementation boundaries and risks

- Register Books alongside Docs and Sheets in [product routing](../prefill-web/src/product.ts), the lazy entry, app switcher, build, manifests and deployment paths. Use the Drive session and storage identity. Check direct links, sign-in return and unlock handoff.
- Extend [Drive's catalog](../prefill-notes/apps/notes-web/src/suite/storage.ts) and [file browser](../prefill-notes/apps/notes-web/src/suite/Suite.tsx). Keep ordinary file records. Propose separate encrypted Drive records for membership, preferences, progress and individual marks, keyed by owner, source and immutable file ID. Explicitly exclude those records from file lists, sharing, attachment traversal and original downloads. Verify older clients preserve them. Count persisted metadata against existing storage. Never duplicate book bytes for membership.
- Reuse PDF.js and extract rendering and coordinate helpers from [Notes PDF reader](../prefill-notes/apps/notes-web/src/screens/PdfReader.tsx). Keep existing Notes page bodies and marks intact. Evaluate an EPUB renderer with real fixtures before selecting it. Isolate book content, disable scripts and remote loads, bound archive expansion and require confirmation for external navigation. Explain damaged, locked or unsupported editions and preserve the file. Assume DRM-free books for launch.
- PDF anchors store page index, unrotated page-space quads or paths, text and context. EPUB stores spine item, CFI range and quote with surrounding text. Save a content revision separately from metadata changes. After replacement, reattach only unambiguous matches. List unresolved notes under Needs review with original quote and manual relink.
- Cache encrypted downloads on request. Distinguish Remove download from Remove from library. Keep local search indexes protected and clear unlocked data on lock or sign-out. Queue edits by ID with deletion markers, retry idempotently and retain competing edits for review. Offer Resume on another device when positions diverge.
- Render visible pages and neighbors only. Cancel stale jobs, limit high-resolution canvases and index in the background. Measure full-file decryption and memory on a low-memory phone before promising large-file performance. Test storage cleanup, record volume and sync costs before committing to mark granularity.

## Release review

Run the [ordered tasks](todo.md) in four stages. First validate the Drive round trip, then reading, then markup, then recovery and accessibility. Prototype the narrow note editor and wide study view first. Test with a novel, RTL chapter, illustrated fixed EPUB, scanned PDF, two-column paper and a long textbook.

At 320 × 568, 390 × 844, 844 × 390, 768 × 1024, 1024 × 768, 1440 × 900 and 2560 × 1440, repeat import → resume → annotate → resize → search → return. Include split view, 200% text, 400% browser zoom, dark mode, keyboard only, touch, stylus, VoiceOver and NVDA. Require no lost passage, hidden primary action, clipped menu or silent data loss. Verify original file bytes and account usage before and after adding a Drive book and sharing it with a second account.

Open design decisions for prototype review include automatic library membership on first Drive open, default upload folder and whether readers prefer scrolling or paging by default. Start with continuous PDF and paged EPUB. Keep each choice reversible.
