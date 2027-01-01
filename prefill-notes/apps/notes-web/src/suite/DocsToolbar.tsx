import { ChevronIcon } from "./bits";



import { shortcutHint, ToolSvg, Tool } from "./docs-ui";
import type { DocsController } from "./docs-controller-types";
export function DocsToolbar({ c }: { c: DocsController }) {
  const {
    phone,
    outline,
    toggleOutline,
    outlineTouched,
    menu,
    finding,
    setFinding,
    panel,
    setPanel,
    focus,
    active,
    canUndo,
    canRedo,
    chain,
    stepIndent,
    clearFormatting,
    styleValue,
    applyBlockStyle,
    toggleFind,
    openLink,
    pickMenu,
    formatMenu,
    insertMenu,
    exportMenu,
    editMenu,
    viewMenu,
    alignmentButtons,
    colorControls,
    spacingControl,
    fontFamilySelect,
    fontSizeStepper,
  } = c;
  return (<>
        {!focus && !phone && (
          <div className="editor-menubar doc-menubar" role="group" aria-label="Document menus">
            <div className="doc-menu-wrap">
              <button type="button" className="doc-menu-btn" aria-haspopup="menu" aria-expanded={menu === "export"} onClick={() => pickMenu("export")}>File</button>
              {menu === "export" && exportMenu}
            </div>
            <div className="doc-menu-wrap">
              <button type="button" className="doc-menu-btn" aria-haspopup="menu" aria-expanded={menu === "edit"} onClick={() => pickMenu("edit")}>Edit</button>
              {menu === "edit" && editMenu}
            </div>
            <div className="doc-menu-wrap">
              <button type="button" className="doc-menu-btn" aria-haspopup="menu" aria-expanded={menu === "view"} onClick={() => pickMenu("view")}>View</button>
              {menu === "view" && viewMenu}
            </div>
            <div className="doc-menu-wrap">
              <button type="button" className="doc-menu-btn" aria-haspopup="menu" aria-expanded={menu === "insert"} onClick={() => pickMenu("insert")}>Insert</button>
              {menu === "insert" && insertMenu}
            </div>
            <div className="doc-menu-wrap">
              <button type="button" className="doc-menu-btn" aria-haspopup="menu" aria-expanded={menu === "format"} onClick={() => pickMenu("format")}>Format</button>
              {menu === "format" && formatMenu}
            </div>
          </div>
        )}

        {!focus && !phone && (
          <div
            className="tools doc-tools"
            role="toolbar"
            aria-label="Document tools"
            onMouseDown={(e) => {
              if (!(e.target as Element).closest("select, input")) e.preventDefault();
            }}
          >
            <Tool icon="sidebar" label="Outline" active={outline} onClick={() => ((outlineTouched.current = true), toggleOutline(!outline))} />
            <span className="doc-sep" />
            <Tool icon="undo" label={`Undo (${shortcutHint("Z")})`} disabled={!canUndo} onClick={() => chain().undo().run()} />
            <Tool icon="redo" label={`Redo (${shortcutHint("Z", true)})`} disabled={!canRedo} onClick={() => chain().redo().run()} />
            <button type="button" className="doc-tool-icon" title={`Print (${shortcutHint("P")})`} aria-label={`Print (${shortcutHint("P")})`} onClick={() => window.print()}>
              <ToolSvg>
                <path d="M6 7V3h8v4M6 14H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-2" />
                <rect x="6" y="11" width="8" height="6" rx="0.5" />
              </ToolSvg>
            </button>
            <span className="doc-sep" />
            <select
              className="doc-style-dropdown"
              aria-label="Text style"
              value={styleValue}
              onChange={(e) => applyBlockStyle(e.target.value)}
            >
              <option value="p">Normal text</option>
              <option value="h1">Heading 1</option>
              <option value="h2">Heading 2</option>
              <option value="h3">Heading 3</option>
              <option value="h4">Heading 4</option>
              <option value="quote">Quote</option>
            </select>
            <span className="doc-sep" />
            {fontFamilySelect}
            <span className="doc-sep" />
            {fontSizeStepper}
            <span className="doc-sep" />
            <span className="doc-quick" role="group" aria-label="Text formatting">
              <Tool icon="bold" label={`Bold (${shortcutHint("B")})`} active={active.bold} onClick={() => chain().toggleBold().run()} />
              <Tool icon="italic" label={`Italic (${shortcutHint("I")})`} active={active.italic} onClick={() => chain().toggleItalic().run()} />
              <Tool icon="underline" label={`Underline (${shortcutHint("U")})`} active={active.underline} onClick={() => chain().toggleUnderline().run()} />
              <button type="button" className="doc-tool-icon" title="Strikethrough" aria-label="Strikethrough" aria-pressed={active.strike} onClick={() => chain().toggleStrike().run()}>
                <ToolSvg>
                  <path d="M14 5.5c-.7-1-2-1.5-3.8-1.5-2.3 0-3.7 1.1-3.7 2.6 0 .8.3 1.4.8 1.9" />
                  <path d="M5.7 14.2c.8 1.2 2.2 1.8 4.4 1.8 2.5 0 4.1-1.2 4.1-2.9 0-.8-.3-1.4-.9-1.9" />
                  <path d="M3 10h14" />
                </ToolSvg>
              </button>
              {colorControls}
            </span>
            <span className="doc-sep" />
            <Tool icon="link" label={`Insert link (${shortcutHint("K")})`} active={active.link} onClick={openLink} dataLinkTrigger />
            <span className="doc-sep" />
            {alignmentButtons}
            {spacingControl}
            <span className="doc-sep" />
            <span className="doc-quick" role="group" aria-label="Lists and indent">
              <button type="button" className="doc-tool-icon" title="Checklist" aria-label="Checklist" aria-pressed={active.tasks} onClick={() => chain().toggleTaskList().run()}>
                <ToolSvg>
                  <rect x="2.5" y="3.5" width="4.5" height="4.5" rx="0.7" />
                  <path d="m3.5 5.8 1 1 2-2.2" />
                  <path d="M9.5 5.8h8" />
                  <rect x="2.5" y="11.5" width="4.5" height="4.5" rx="0.7" />
                  <path d="M9.5 13.8h8" />
                </ToolSvg>
              </button>
              <Tool icon="list-ul" label="Bulleted list" active={active.bullets} onClick={() => chain().toggleBulletList().run()} />
              <button type="button" className="doc-tool-icon" title="Numbered list" aria-label="Numbered list" aria-pressed={active.numbered} onClick={() => chain().toggleOrderedList().run()}>
                <ToolSvg>
                  <path d="M8.5 5.5h9M8.5 10h9M8.5 14.5h9" />
                  <path d="M3.2 4.5 4.2 3.8V7M3 11.4c0-.9 1.6-.9 1.6 0 0 .6-1.6 1.6-1.6 1.6h1.8M3 14.4h1.6l-.9 1h.3c.8 0 .8 1.4 0 1.4H3" strokeWidth="1.2" />
                </ToolSvg>
              </button>
              <button type="button" className="doc-tool-icon" title="Decrease indent" aria-label="Decrease indent" onClick={() => stepIndent(-36)}>
                <ToolSvg>
                  <path d="M3 4.5h14M8.5 8.5h8.5M8.5 12h8.5M3 15.5h14" />
                  <path d="m6 8.2-2.5 2 2.5 2" />
                </ToolSvg>
              </button>
              <button type="button" className="doc-tool-icon" title="Increase indent" aria-label="Increase indent" onClick={() => stepIndent(36)}>
                <ToolSvg>
                  <path d="M3 4.5h14M8.5 8.5h8.5M8.5 12h8.5M3 15.5h14" />
                  <path d="m3.5 8.2 2.5 2-2.5 2" />
                </ToolSvg>
              </button>
            </span>
            <span className="doc-sep" />
            <button type="button" className="doc-tool-icon" title="Clear formatting" aria-label="Clear formatting" onClick={clearFormatting}>
              <ToolSvg>
                <path d="M5 4h9M10 4l-3 11M4.5 16l3.5-2" />
                <path d="m12.5 11.5 4 4m0-4-4 4" />
              </ToolSvg>
            </button>
          </div>
        )}

        {!focus && phone && (
          <div className="tools doc-tools doc-tools-compact" role="toolbar" aria-label="Document tools" onMouseDown={(e) => e.preventDefault()}>
            <Tool icon="sidebar" label="Outline" active={outline} onClick={() => ((outlineTouched.current = true), toggleOutline(!outline))} />
            <Tool icon="search" label="Find and replace" active={finding} onClick={toggleFind} />
            <Tool icon="undo" label={`Undo (${shortcutHint("Z")})`} disabled={!canUndo} onClick={() => chain().undo().run()} />
            <Tool icon="redo" label={`Redo (${shortcutHint("Z", true)})`} disabled={!canRedo} onClick={() => chain().redo().run()} />
            <button type="button" className={`doc-menu-btn ${panel ? "on" : ""}`} aria-expanded={panel} onClick={() => { setFinding(false); setPanel((p) => !p); }}>
              Aa Format
            </button>
            <div className="doc-menu-wrap">
              <button type="button" className="doc-menu-btn" aria-haspopup="menu" aria-expanded={menu === "insert"} onClick={() => (setPanel(false), pickMenu("insert"))}>
                Insert <ChevronIcon dir="down" size={11} />
              </button>
              {menu === "insert" && insertMenu}
            </div>
            <div className="doc-menu-wrap">
              <button type="button" className="doc-menu-btn" aria-haspopup="menu" aria-expanded={menu === "export"} onClick={() => (setPanel(false), pickMenu("export"))}>
                File <ChevronIcon dir="down" size={11} />
              </button>
              {menu === "export" && exportMenu}
            </div>
          </div>
        )}

  </>);
}
