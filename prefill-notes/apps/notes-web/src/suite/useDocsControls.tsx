import { motionRect } from "./product-motion";

import { updateTextFormat } from "./docs-extensions";


import { ToolSvg, PRESET_SIZES, TEXT_COLOR_SWATCHES, HIGHLIGHT_SWATCHES, LINE_SPACINGS } from "./docs-ui";
import type { DocsBase } from "./docs-controller-types";
export function useDocsControls(c: DocsBase) {
  const {
    menu,
    setMenu,
    sizeInput,
    setSizeInput,
    textFormat,
    currentFont,
    fontOptions,
    currentAlign,
    currentLineHeight,
    hasSpaceBefore,
    hasSpaceAfter,
    applyFontSize,
    stepFontSize,
    align,
    setParaAttr,
    pickMenu,
    editor,
  } = c;
  const alignmentButtons = (
    <span className="doc-quick" role="group" aria-label="Paragraph alignment">
      {(["left", "center", "right", "justify"] as const).map((value) => (
        <button
          key={value}
          type="button"
          className="doc-tool-icon"
          title={"Align " + value}
          aria-label={"Align " + value}
          aria-pressed={currentAlign === value}
          onClick={() => align(value)}
        >
          <ToolSvg>
            <path
              d={
                value === "left"
                  ? "M3 5h14M3 9h9M3 13h14M3 17h9"
                  : value === "center"
                    ? "M3 5h14M6 9h8M3 13h14M6 17h8"
                    : value === "right"
                      ? "M3 5h14M8 9h9M3 13h14M8 17h9"
                      : "M3 5h14M3 9h14M3 13h14M3 17h14"
              }
            />
          </ToolSvg>
        </button>
      ))}
    </span>
  );

  const colorControls = (
    <>
      <div className="doc-menu-wrap" style={{ position: "relative" }}>
        <button
          type="button"
          className="doc-color-btn"
          title="Text color"
          aria-label="Text color"
          aria-haspopup="dialog"
          aria-expanded={menu === "textColor"}
          onClick={() => pickMenu("textColor")}
        >
          <span className="doc-color-glyph">A</span>
          <span className="doc-color-bar" style={{ background: textFormat.color || "currentColor" }} />
        </button>
        {menu === "textColor" && (
          <div className="doc-pop" role="dialog" aria-label="Text color" onMouseDown={(e) => e.stopPropagation()}>
            <div className="doc-pop-head">Text color</div>
            <div className="doc-swatches">
              {TEXT_COLOR_SWATCHES.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`doc-swatch${textFormat.color?.toLowerCase() === c ? " on" : ""}`}
                  style={{ background: c }}
                  title={c}
                  aria-label={`Color ${c}`}
                  onClick={() => { updateTextFormat(editor, { color: c }); setMenu(null); }}
                />
              ))}
            </div>
            <div className="doc-color-foot">
              <label className="doc-color-custom">
                <input
                  type="color"
                  aria-label="Custom text color"
                  value={textFormat.color || "#202124"}
                  onChange={(e) => updateTextFormat(editor, { color: e.target.value })}
                />
                Custom
              </label>
              <button type="button" className="doc-pop-reset" onClick={() => { updateTextFormat(editor, { color: null }); setMenu(null); }}>
                Reset
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="doc-menu-wrap" style={{ position: "relative" }}>
        <button
          type="button"
          className="doc-color-btn"
          title="Highlight color"
          aria-label="Highlight color"
          aria-haspopup="dialog"
          aria-expanded={menu === "highlight"}
          onClick={() => pickMenu("highlight")}
        >
          <span className="doc-color-glyph">
            <ToolSvg size={15}>
              <path d="M12.5 3.5 16.5 7.5 8 16H4v-4l8.5-8.5z" />
              <path d="m10.5 5.5 4 4" />
            </ToolSvg>
          </span>
          <span className="doc-color-bar" style={{ background: textFormat.backgroundColor || "transparent", border: textFormat.backgroundColor ? "0" : "1px solid var(--edit-line)" }} />
        </button>
        {menu === "highlight" && (
          <div className="doc-pop" role="dialog" aria-label="Highlight color" onMouseDown={(e) => e.stopPropagation()}>
            <div className="doc-pop-head">Highlight color</div>
            <div className="doc-swatches">
              {HIGHLIGHT_SWATCHES.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`doc-swatch${textFormat.backgroundColor?.toLowerCase() === c ? " on" : ""}`}
                  style={{ background: c }}
                  title={c}
                  aria-label={`Highlight ${c}`}
                  onClick={() => {
                    const selection = window.getSelection();
                    const rect = selection?.rangeCount ? selection.getRangeAt(0).getBoundingClientRect() : null;
                    updateTextFormat(editor, { backgroundColor: c });
                    if (rect?.width) motionRect(rect, "highlight");
                    setMenu(null);
                  }}
                />
              ))}
            </div>
            <div className="doc-color-foot">
              <button type="button" className="doc-pop-reset" onClick={() => { updateTextFormat(editor, { backgroundColor: null }); setMenu(null); }}>
                None
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  );

  const spacingControl = (
    <div className="doc-menu-wrap" style={{ position: "relative" }}>
      <button
        type="button"
        className="doc-tool-icon"
        title="Line and paragraph spacing"
        aria-label="Line and paragraph spacing"
        aria-haspopup="menu"
        aria-expanded={menu === "spacing"}
        onClick={() => pickMenu("spacing")}
      >
        <ToolSvg>
          <path d="M9 5h8M9 10h8M9 15h8" />
          <path d="M4.5 4v12M2.5 6l2-2 2 2M2.5 14l2 2 2-2" />
        </ToolSvg>
      </button>
      {menu === "spacing" && (
        <div className="doc-pop doc-spacing-pop" role="menu" aria-label="Line and paragraph spacing" onMouseDown={(e) => e.stopPropagation()}>
          {LINE_SPACINGS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              role="menuitemradio"
              aria-checked={currentLineHeight === opt.value}
              onClick={() => { setParaAttr({ lineHeight: opt.value }); setMenu(null); }}
            >
              <span>{opt.label}</span>
              {currentLineHeight === opt.value && <span aria-hidden>✓</span>}
            </button>
          ))}
          <div className="doc-menu-sep" />
          <button
            type="button"
            role="menuitem"
            onClick={() => { setParaAttr({ spaceBefore: hasSpaceBefore ? "0pt" : "12pt" }); setMenu(null); }}
          >
            {hasSpaceBefore ? "Remove space before paragraph" : "Add space before paragraph"}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => { setParaAttr({ spaceAfter: hasSpaceAfter ? "0pt" : "10pt" }); setMenu(null); }}
          >
            {hasSpaceAfter ? "Remove space after paragraph" : "Add space after paragraph"}
          </button>
        </div>
      )}
    </div>
  );

  const fontFamilySelect = (
    <select
      className="doc-font-select"
      aria-label="Font family"
      value={currentFont}
      onChange={(e) => updateTextFormat(editor, { fontFamily: e.target.value || null })}
    >
      <option value="">Default font</option>
      {fontOptions.map((f) => (
        <option key={f} value={f} style={{ fontFamily: f }}>{f}</option>
      ))}
    </select>
  );

  const fontSizeStepper = (
    <span className="doc-size-stepper" role="group" aria-label="Font size">
      <button type="button" aria-label="Decrease font size" title="Decrease font size" onClick={() => stepFontSize(-1)}>
        −
      </button>
      <input
        aria-label="Font size"
        list="doc-font-sizes"
        inputMode="decimal"
        placeholder="Size"
        value={sizeInput}
        onChange={(e) => setSizeInput(e.target.value)}
        onBlur={() => applyFontSize(sizeInput)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            applyFontSize(sizeInput);
            editor.commands.focus();
          }
        }}
      />
      <datalist id="doc-font-sizes">
        {PRESET_SIZES.map((n) => <option key={n} value={n} />)}
      </datalist>
      <button type="button" aria-label="Increase font size" title="Increase font size" onClick={() => stepFontSize(1)}>
        +
      </button>
    </span>
  );

  return { alignmentButtons, colorControls, spacingControl, fontFamilySelect, fontSizeStepper };
}
