import { BorderStyle, BorderType } from "@ironcalc/wasm-xlsx";
import { ChevronIcon } from "./bits";
import { SheetIcon } from "./SheetIcons";
import { ColorPopover } from "./sheet-ui";
import type { SheetEditorContext } from "./sheet-context";

export function SheetColorTools({ ctx }: { ctx: SheetEditorContext }) {
  const { popover, setPopover, borderStyle, setBorderStyle, borderColor, setBorderColor, focusSheet, fontColorHex, fillColorHex, applyStyle, applyBorder, applyMerge, togglePopover } = ctx;
  return (
    <>

<div className="sheet-pop-wrap">
            <button type="button" className="sheet-tool-btn sheet-tool-color-btn" aria-label="Text color" title={fontColorHex ? `Text color (${fontColorHex})` : "Text color"} aria-haspopup="dialog" aria-expanded={popover === "textColor"} onClick={() => togglePopover("textColor")}>
              <SheetIcon name="textColor" size={14} />
              <span className="sheet-color-bar" style={{ background: fontColorHex || "var(--edit-ink, #202124)" }} />
            </button>
            {popover === "textColor" && (
              <ColorPopover
                label="Text color"
                current={fontColorHex}
                resetLabel="Reset to default"
                onPick={(hex) => {
                  applyStyle("font.color", hex);
                  setPopover(null);
                  focusSheet();
                }}
              />
            )}
          </div>
<span className="doc-sep" />
<div className="sheet-pop-wrap">
            <button type="button" className="sheet-tool-btn sheet-tool-color-btn" aria-label="Fill color" title={fillColorHex ? `Fill color (${fillColorHex})` : "Fill color"} aria-haspopup="dialog" aria-expanded={popover === "fillColor"} onClick={() => togglePopover("fillColor")}>
              <SheetIcon name="fill" size={14} />
              <span className="sheet-color-bar sheet-fill-bar" data-empty={!fillColorHex ? "true" : undefined} style={fillColorHex ? { background: fillColorHex } : undefined} />
            </button>
            {popover === "fillColor" && (
              <ColorPopover
                label="Fill color"
                current={fillColorHex}
                resetLabel="No fill / Reset"
                onPick={(hex) => {
                  applyStyle("fill.color", hex);
                  setPopover(null);
                  focusSheet();
                }}
              />
            )}
          </div>
<div className="sheet-pop-wrap">
            <button type="button" className="sheet-tool-btn" aria-label="Borders" title="Borders" aria-haspopup="dialog" aria-expanded={popover === "borders"} onClick={() => togglePopover("borders")}>
              <SheetIcon name="borders" /><ChevronIcon dir="down" size={10} className="sheet-tool-caret" />
            </button>
            {popover === "borders" && (
              <div className="sheet-pop" role="dialog" aria-label="Borders">
                <div className="sheet-pop-label">Borders</div>
                <div className="sheet-border-grid">
                  {([
                    [BorderType.All, "⊞", "All"],
                    [BorderType.Inner, "✛", "Inner"],
                    [BorderType.Outer, "□", "Outer"],
                    [BorderType.Top, "▔", "Top"],
                    [BorderType.Bottom, "▁", "Bottom"],
                    [BorderType.Left, "▏", "Left"],
                    [BorderType.Right, "▕", "Right"],
                    [BorderType.None, "×", "Clear"],
                  ] as const).map(([type, glyph, label]) => (
                    <button key={type} type="button" onClick={() => { applyBorder(type); focusSheet(); }}>
                      <span style={{ fontSize: 14, lineHeight: 1 }}>{glyph}</span>
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
                <div className="sheet-border-controls">
                  <select aria-label="Border line style" value={borderStyle} onChange={(e) => setBorderStyle(e.target.value as BorderStyle)}>
                    <option value={BorderStyle.Thin}>Thin</option>
                    <option value={BorderStyle.Medium}>Medium</option>
                    <option value={BorderStyle.Thick}>Thick</option>
                    <option value={BorderStyle.Dotted}>Dotted</option>
                    <option value={BorderStyle.Double}>Double</option>
                    <option value={BorderStyle.MediumDashed}>Dashed</option>
                  </select>
                  <input type="color" aria-label="Border color" value={borderColor} onChange={(e) => setBorderColor(e.target.value)} />
                </div>
              </div>
            )}
          </div>
<div className="sheet-pop-wrap">
            <button type="button" className="sheet-tool-btn" aria-label="Merge cells" title="Merge cells" aria-haspopup="menu" aria-expanded={popover === "merge"} onClick={() => togglePopover("merge")}>
              <SheetIcon name="merge" /><ChevronIcon dir="down" size={10} className="sheet-tool-caret" />
            </button>
            {popover === "merge" && (
              <div className="sheet-pop sheet-pop-list" role="menu" aria-label="Merge options">
                <button type="button" role="menuitem" onClick={() => { applyMerge("all"); focusSheet(); }}>Merge all</button>
                <button type="button" role="menuitem" onClick={() => { applyMerge("across"); focusSheet(); }}>Merge horizontally</button>
                <button type="button" role="menuitem" onClick={() => { applyMerge("down"); focusSheet(); }}>Merge vertically</button>
                <button type="button" role="menuitem" onClick={() => { applyMerge("unmerge"); focusSheet(); }}>Unmerge</button>
              </div>
            )}
          </div>
<span className="doc-sep" />
    </>
  );
}
