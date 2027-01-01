import { useState } from "react";

import { col } from "./grid";



export function SplitColumnsDialog({
  colIndex,
  onSplit,
  onClose,
}: {
  colIndex: number;
  onSplit: (delimiter: string) => void;
  onClose: () => void;
}) {
  const [preset, setPreset] = useState(",");
  const [custom, setCustom] = useState("|");

  return (
    <div className="sheet-modal-backdrop" onClick={onClose}>
      <form
        className="sheet-modal sheet-modal-sm"
        role="dialog"
        aria-modal="true"
        aria-label="Split text to columns"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          onSplit(preset === "custom" ? custom : preset);
        }}
      >
        <div className="sheet-pop-head">
          <strong>Split text to columns <span className="font-mono text-[11.5px] text-muted">Col {col(colIndex - 1)}</span></strong>
          <button type="button" className="sheet-pop-x" aria-label="Close" onClick={onClose}>×</button>
        </div>
        <label className="sheet-field">
          <span>Separator</span>
          <select value={preset} onChange={(e) => setPreset(e.target.value)}>
            <option value=",">Comma (,)</option>
            <option value=";">Semicolon (;)</option>
            <option value={"\t"}>Tab</option>
            <option value=" ">Space</option>
            <option value="custom">Custom…</option>
          </select>
        </label>
        {preset === "custom" && (
          <label className="sheet-field">
            <span>Custom separator</span>
            <input type="text" value={custom} onChange={(e) => setCustom(e.target.value)} autoFocus required />
          </label>
        )}
        <div className="sheet-dialog-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary">Split</button>
        </div>
      </form>
    </div>
  );
}

// ── Keyboard Shortcuts Modal (Cmd/Ctrl+/) ───────────────────────────────────
