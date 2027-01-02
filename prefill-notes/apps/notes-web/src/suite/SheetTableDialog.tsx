import { useState } from "react";


import { TABLE_THEMES, type TableOptions } from "./sheets-tables";


export function TablePopover({
  targetRangeLabel,
  hasData,
  onConvert,
  onCreateBlank,
  onAlternatingOnly,
  onRemoveFormatting,
  onClose,
}: {
  targetRangeLabel: string;
  hasData: boolean;
  onConvert: (opts: TableOptions) => void;
  onCreateBlank: (opts: TableOptions & { rows: number; cols: number }) => void;
  onAlternatingOnly: (themeId: string, hasHeader: boolean) => void;
  onRemoveFormatting: () => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<"convert" | "create">(hasData ? "convert" : "create");
  const [themeId, setThemeId] = useState("green");
  const [hasHeader, setHasHeader] = useState(true);
  const [bandedRows, setBandedRows] = useState(true);
  const [totalRow, setTotalRow] = useState(false);
  const [autoFit, setAutoFit] = useState(true);
  const [rows, setRows] = useState(6);
  const [cols, setCols] = useState(4);

  return (
    <div className="sheet-pop sheet-table-pop" role="dialog" aria-label="Tables">
      <div className="sheet-pop-head">
        <span className="sheet-pop-label">Table</span>
        <button type="button" className="sheet-pop-x" aria-label="Close table menu" onClick={onClose}>
          ×
        </button>
      </div>

      <div className="sheet-seg" role="tablist" aria-label="Table mode">
        <button type="button" role="tab" aria-selected={mode === "convert"} onClick={() => setMode("convert")}>
          Convert range
        </button>
        <button type="button" role="tab" aria-selected={mode === "create"} onClick={() => setMode("create")}>
          New table
        </button>
      </div>

      {mode === "convert" ? (
        <div className="sheet-table-range">
          Range: <code>{targetRangeLabel}</code>
        </div>
      ) : (
        <div className="sheet-table-dims">
          <label>
            <span>Rows</span>
            <input
              type="number"
              min={2}
              max={200}
              value={rows}
              onChange={(e) => setRows(Math.max(2, Math.min(200, Number(e.target.value) || 2)))}
            />
          </label>
          <label>
            <span>Columns</span>
            <input
              type="number"
              min={1}
              max={30}
              value={cols}
              onChange={(e) => setCols(Math.max(1, Math.min(30, Number(e.target.value) || 1)))}
            />
          </label>
        </div>
      )}

      <div className="sheet-pop-label" style={{ marginTop: 8 }}>
        Style
      </div>
      <div className="sheet-theme-grid" role="radiogroup" aria-label="Table theme">
        {TABLE_THEMES.map((t) => (
          <button
            key={t.id}
            type="button"
            role="radio"
            aria-checked={themeId === t.id}
            className="sheet-theme-chip"
            title={t.name}
            onClick={() => setThemeId(t.id)}
          >
            <span className="sheet-theme-preview">
              <i style={{ background: t.headerBg }} />
              <i style={{ background: t.stripeBg }} />
              <i style={{ background: t.bodyBg }} />
            </span>
            <span>{t.name}</span>
          </button>
        ))}
      </div>

      <div className="sheet-table-checks">
        <label>
          <input type="checkbox" checked={hasHeader} onChange={(e) => setHasHeader(e.target.checked)} />
          Header row
        </label>
        <label>
          <input type="checkbox" checked={bandedRows} onChange={(e) => setBandedRows(e.target.checked)} />
          Alternating colors
        </label>
        <label>
          <input type="checkbox" checked={totalRow} onChange={(e) => setTotalRow(e.target.checked)} />
          Total row (=SUM)
        </label>
        <label>
          <input type="checkbox" checked={autoFit} onChange={(e) => setAutoFit(e.target.checked)} />
          Auto-fit columns
        </label>
      </div>

      <div className="sheet-dialog-actions">
        <button
          type="button"
          className="primary"
          onClick={() => {
            if (mode === "convert") {
              onConvert({ themeId, hasHeader, bandedRows, totalRow, autoFit });
            } else {
              onCreateBlank({ themeId, hasHeader, bandedRows, totalRow, autoFit, rows, cols });
            }
          }}
        >
          {mode === "convert" ? "Apply table" : "Insert table"}
        </button>
      </div>

      <div className="sheet-table-footer">
        <button type="button" onClick={() => onAlternatingOnly(themeId, hasHeader)}>
          Alternating colors only
        </button>
        <button type="button" onClick={onRemoveFormatting}>
          Clear table style
        </button>
      </div>
    </div>
  );
}

// ── Insert / Edit Hyperlink Dialog (Cmd/Ctrl+K) ─────────────────────────────
