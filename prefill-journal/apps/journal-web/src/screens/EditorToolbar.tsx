import { Glyph } from "./Glyph";
import { PEN_LABEL } from "../journal/look";
import { PENS, type Pen, type Stroke } from "../journal/types";
import type { EditorModel } from "./useEditorController";
export function EditorToolbar({ c }: { c: EditorModel }) {
  const {
    store,
    setPanel,
    size,
    setSize,
    ink,
    setInk,
    right,
    pen,
    canWrite,
    draw,
    setDraw,
    setPen,
    area,
    history,
    rewind,
  } = c;
  return (
<>{canWrite && (
        <div className="journal-tools relative z-20 my-3 shrink-0">
          <div className="tool-dock" role="toolbar" aria-label="Journal tools">
            <button
              aria-label="Write"
              title="Write"
              aria-pressed={!draw}
              onClick={() => {
                setDraw(null);
                area.current?.focus();
              }}
            >
              <Glyph name="text" />
              <span className="max-md:hidden">Write</span>
            </button>
            <button aria-label="Draw" title="Draw (D)" aria-pressed={draw === "doodle"} onClick={() => setDraw("doodle")}>
              <Glyph name="pen" />
              <span className="max-md:hidden">Draw</span>
            </button>
            <button aria-label="Erase" title="Erase (E)" aria-pressed={draw === "eraser"} onClick={() => setDraw("eraser")}>
              <Glyph name="eraser" />
            </button>
            <i />
            <button aria-label="Insert" title="Insert" className="insert-tool" onClick={() => setPanel("Insert")}>
              <Glyph name="insert" />
              <span>Insert</span>
            </button>
            <i />
            <button aria-label="Undo" title="Undo" disabled={!history.canUndo(right)} onClick={() => rewind("undo")}>
              <Glyph name="undo" />
            </button>
            <button aria-label="Redo" title="Redo" disabled={!history.canRedo(right)} onClick={() => rewind("redo")}>
              <Glyph name="redo" />
            </button>
            {draw === "doodle" && (
              <>
                <i />
                <label className="flex items-center gap-1 font-mono text-[11px] text-muted">
                  Handwriting
                  <select aria-label="Handwriting" title="Handwriting style" value={pen} onChange={(e) => setPen(e.target.value as Pen)}>
                    {PENS.map((p) => (
                      <option key={p} value={p}>
                        {PEN_LABEL[p]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex items-center gap-1 font-mono text-[11px] text-muted">
                  Pen
                  <select aria-label="Pen width" className="h-8 border border-hair bg-paper px-1 text-[12px]" value={size} onChange={(e) => setSize(Number(e.target.value))}>
                    {[1, 2, 4, 6].map((w) => (
                      <option key={w} value={w}>
                        {w} px
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex items-center gap-1 font-mono text-[11px] text-muted">
                  Ink
                  <select
                    aria-label="Ink colour"
                    className="h-8 border border-hair bg-paper px-1 text-[12px]"
                    value={ink ?? ""}
                    onChange={(e) => setInk((e.target.value || undefined) as Stroke["ink"])}
                  >
                    <option value="">Default</option>
                    <option value="blue">Blue</option>
                    <option value="red">Red</option>
                    <option value="green">Green</option>
                  </select>
                </label>
              </>
            )}
            {!draw && (
              <>
                <i />
                <div className="hidden items-center gap-1 sm:flex" role="group" aria-label="Text size">
                  {(["small", "medium", "large"] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      aria-label={`${t[0].toUpperCase() + t.slice(1)} text`}
                      title={`${t[0].toUpperCase() + t.slice(1)} text`}
                      aria-pressed={store.settings.textSize === t}
                      onClick={() => store.saveSettings({ textSize: t })}
                      className={`!min-w-7 !px-1.5 font-mono !text-[11px] ${t === "small" ? "!text-[10px]" : t === "large" ? "!text-[13px]" : ""}`}
                    >
                      A
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}</>
  );
}
