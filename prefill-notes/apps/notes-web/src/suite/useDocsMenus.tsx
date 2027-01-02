import { download } from "./storage";
import { deleteColumn, deleteRow } from "./docs-table";
import { foldDocument } from "./product-motion";

import { downloadWord } from "./docs-io";
import { docDate } from "./docs-date";


import { shortcutHint, DOC_STYLES } from "./docs-ui";
import type { DocsBase } from "./docs-controller-types";
export function useDocsMenus(c: DocsBase) {
  const {
    data,
    items,
    outline,
    toggleOutline,
    outlineTouched,
    importInput,
    menu,
    setMenu,
    finding,
    setFocus,
    setPageSetupOpen,
    active,
    canUndo,
    canRedo,
    chain,
    tableBorderStyle,
    stepIndent,
    clearFormatting,
    docStyle,
    setStyle,
    toggleFind,
    openLink,
    insertLiveSheet,
    toggleTableBorders,
    sheetItems,
    editor,
    imageInput,
  } = c;
  // ── Menus ──

  const formatMenu = (
    <div className="doc-menu" role="menu" aria-label="Format">
      {(
        [
          ["Bold", () => chain().toggleBold().run(), active.bold, shortcutHint("B")],
          ["Italic", () => chain().toggleItalic().run(), active.italic, shortcutHint("I")],
          ["Underline", () => chain().toggleUnderline().run(), active.underline, shortcutHint("U")],
          ["Strikethrough", () => chain().toggleStrike().run(), active.strike, ""],
          ["Superscript", () => chain().toggleMark("superscript").run(), active.superscript, shortcutHint(".")],
          ["Subscript", () => chain().toggleMark("subscript").run(), active.subscript, shortcutHint(",")],
          ["Inline code", () => chain().toggleCode().run(), active.code, ""],
        ] as [string, () => void, boolean, string][]
      ).map(([label, run, on, hint]) => (
        <button key={label} type="button" role="menuitem" onClick={() => (run(), setMenu(null))} className={on ? "on" : ""}>
          <span>{label}</span>
          {hint && <kbd>{hint}</kbd>}
        </button>
      ))}
      <div className="doc-menu-sep" />
      <div className="doc-menu-label">Lists &amp; indent</div>
      <button type="button" role="menuitem" className={active.tasks ? "on" : ""} onClick={() => (chain().toggleTaskList().run(), setMenu(null))}>
        Checklist
      </button>
      <button type="button" role="menuitem" className={active.bullets ? "on" : ""} onClick={() => (chain().toggleBulletList().run(), setMenu(null))}>
        Bulleted list
      </button>
      <button type="button" role="menuitem" className={active.numbered ? "on" : ""} onClick={() => (chain().toggleOrderedList().run(), setMenu(null))}>
        Numbered list
      </button>
      <button type="button" role="menuitem" onClick={() => (stepIndent(36), setMenu(null))}>
        Increase indent
      </button>
      <button type="button" role="menuitem" onClick={() => (stepIndent(-36), setMenu(null))}>
        Decrease indent
      </button>
      <div className="doc-menu-sep" />
      <button type="button" role="menuitem" onClick={() => (clearFormatting(), setMenu(null))}>
        Clear formatting
      </button>
    </div>
  );

  const insertMenu = (
    <div className="doc-menu doc-insert-menu" role="menu" aria-label="Insert">
      <button type="button" role="menuitem" onClick={openLink}>
        <span>Link…</span>
        <kbd>{shortcutHint("K")}</kbd>
      </button>
      <button type="button" role="menuitem" onClick={() => { setMenu(null); imageInput.current?.click(); }}>
        Image…
      </button>
      <button type="button" role="menuitem" onClick={() => (chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(), setMenu(null))}>
        Table (3×3)
      </button>
      <button type="button" role="menuitem" onClick={() => (chain().setHorizontalRule().run(), setMenu(null))}>
        Divider
      </button>
      <button type="button" role="menuitem" onClick={() => (chain().insertContent([{ type: "pageBreak" }, { type: "paragraph" }]).run(), setMenu(null))}>
        <span>Page break</span>
        <kbd>{shortcutHint("↵")}</kbd>
      </button>
      <button type="button" role="menuitem" onClick={() => (chain().insertContent(docDate()).run(), setMenu(null))}>
        Today's date
      </button>
      {menu === "insert" && active.table && (
        <>
          <div className="doc-menu-sep" />
          <button type="button" role="menuitem" onClick={() => (chain().addRowBefore().run(), setMenu(null))}>
            Add row above
          </button>
          <button type="button" role="menuitem" onClick={() => (chain().addRowAfter().run(), setMenu(null))}>
            Add row below
          </button>
          <button type="button" role="menuitem" onClick={() => (chain().addColumnBefore().run(), setMenu(null))}>
            Add column left
          </button>
          <button type="button" role="menuitem" onClick={() => (chain().addColumnAfter().run(), setMenu(null))}>
            Add column right
          </button>
          <button type="button" role="menuitem" disabled={!editor.can().command(deleteRow)} onClick={() => (chain().command(deleteRow).run(), setMenu(null))}>
            Delete row
          </button>
          <button type="button" role="menuitem" disabled={!editor.can().command(deleteColumn)} onClick={() => (chain().command(deleteColumn).run(), setMenu(null))}>
            Delete column
          </button>
          <button type="button" role="menuitem" onClick={() => { toggleTableBorders(); setMenu(null); }}>
            {tableBorderStyle === "none" ? "Show table borders" : "Make table borderless"}
          </button>
          <button type="button" role="menuitem" onClick={() => (chain().deleteTable().run(), setMenu(null))}>
            Delete table
          </button>
        </>
      )}
      <div className="doc-menu-sep" />
      <div className="doc-menu-label">Live table from Sheets</div>
      {sheetItems.length === 0 && <div className="doc-menu-empty">No spreadsheets yet</div>}
      {sheetItems.map((s) => (
        <button key={s.id} type="button" role="menuitem" onClick={() => insertLiveSheet(s.id)}>
          {s.data.name}
        </button>
      ))}
      <div className="doc-menu-sep" />
      <div className="doc-menu-label">Document style</div>
      <div className="doc-style-chips">
        {DOC_STYLES.map((s) => (
          <button key={s.id} type="button" aria-pressed={docStyle === s.id} onClick={() => setStyle(s.id)}>
            {s.label}
          </button>
        ))}
      </div>
    </div>
  );

  const exportMenu = (
    <div className="doc-menu" role="menu" aria-label="File">
      <button type="button" role="menuitem" onClick={() => { setMenu(null); importInput.current?.click(); }}>
        Insert document or text…
      </button>
      <button type="button" role="menuitem" onClick={() => { setMenu(null); setPageSetupOpen(true); }}>
        Page setup…
      </button>
      <div className="doc-menu-sep" />
      <div className="doc-menu-label">Download</div>
      <button type="button" role="menuitem" onClick={() => { setMenu(null); void downloadWord(data.name, editor.getJSON(), { items }); }}>
        Word document (.docx)
      </button>
      <button type="button" role="menuitem" onClick={() => (download(data.name + ".md", new Blob([editor.getMarkdown()], { type: "text/markdown" })), foldDocument(), setMenu(null))}>
        Markdown (.md)
      </button>
      <button type="button" role="menuitem" onClick={() => (setMenu(null), window.print())}>
        <span>Print / PDF</span>
        <kbd>{shortcutHint("P")}</kbd>
      </button>
      <div className="doc-menu-sep" />
      <button type="button" role="menuitem" onClick={() => (setFocus(true), setMenu(null))}>
        Focus writing
      </button>
    </div>
  );

  const editMenu = (
    <div className="doc-menu" role="menu" aria-label="Edit">
      <button type="button" role="menuitem" disabled={!canUndo} onClick={() => (chain().undo().run(), setMenu(null))}>
        Undo <kbd>{shortcutHint("Z")}</kbd>
      </button>
      <button type="button" role="menuitem" disabled={!canRedo} onClick={() => (chain().redo().run(), setMenu(null))}>
        Redo <kbd>{shortcutHint("Z", true)}</kbd>
      </button>
      <button type="button" role="menuitem" onClick={toggleFind}>
        <span>{finding ? "Close find and replace" : "Find and replace"}</span>
        <kbd>{shortcutHint("F")}</kbd>
      </button>
    </div>
  );

  const viewMenu = (
    <div className="doc-menu" role="menu" aria-label="View">
      <button type="button" role="menuitemcheckbox" aria-checked={outline} onClick={() => {
        outlineTouched.current = true;
        toggleOutline(!outline);
        setMenu(null);
      }}>
        Document outline {outline && <span aria-hidden>✓</span>}
      </button>
      <button type="button" role="menuitem" onClick={() => (setPageSetupOpen(true), setMenu(null))}>
        Page setup…
      </button>
      <button type="button" role="menuitem" onClick={() => (setFocus(true), setMenu(null))}>
        Focus writing
      </button>
    </div>
  );

  return { formatMenu, insertMenu, exportMenu, editMenu, viewMenu };
}
