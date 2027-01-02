import { useEffect, useRef, useState } from "react";
import type { Link } from "@ironcalc/wasm-xlsx";




export function LinkDialog({
  cellAddress,
  initialLabel,
  initialLink,
  sheetNames,
  onSave,
  onRemove,
  onClose,
}: {
  cellAddress: string;
  initialLabel: string;
  initialLink?: Link;
  sheetNames: string[];
  onSave: (link: Link, label: string) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<"external" | "internal">(initialLink?.type === "Internal" ? "internal" : "external");
  const [label, setLabel] = useState(initialLabel);
  const [url, setUrl] = useState(initialLink?.type === "External" ? initialLink.target : "");
  const [targetSheet, setTargetSheet] = useState(() => {
    if (initialLink?.type === "Internal") {
      const bang = initialLink.location.indexOf("!");
      if (bang > 0) return initialLink.location.slice(0, bang).replace(/^'|'$/g, "");
    }
    return sheetNames[0] ?? "Sheet 1";
  });
  const [targetCell, setTargetCell] = useState(() => {
    if (initialLink?.type === "Internal") {
      const bang = initialLink.location.indexOf("!");
      if (bang > 0) return initialLink.location.slice(bang + 1);
      return initialLink.location;
    }
    return "A1";
  });
  const urlRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    urlRef.current?.focus();
    urlRef.current?.select();
  }, [kind]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (kind === "external") {
      let cleanUrl = url.trim();
      if (!cleanUrl) return;
      if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(cleanUrl)) {
        cleanUrl = cleanUrl.includes("@") && !cleanUrl.includes("/") ? `mailto:${cleanUrl}` : `https://${cleanUrl}`;
      }
      onSave({ type: "External", target: cleanUrl }, label.trim() || cleanUrl);
    } else {
      const cell = targetCell.trim().toUpperCase() || "A1";
      const safeSheet = targetSheet.includes(" ") ? `'${targetSheet.replaceAll("'", "''")}'` : targetSheet;
      const loc = `${safeSheet}!${cell}`;
      onSave({ type: "Internal", location: loc }, label.trim() || loc);
    }
  };

  return (
    <div className="sheet-modal-backdrop" onClick={onClose}>
      <form className="sheet-modal" role="dialog" aria-modal="true" aria-label="Insert link" onClick={(e) => e.stopPropagation()} onSubmit={handleSubmit}>
        <div className="sheet-pop-head">
          <strong>{initialLink ? "Edit link" : "Insert link"} <span className="font-mono text-[11.5px] text-muted">{cellAddress}</span></strong>
          <button type="button" className="sheet-pop-x" aria-label="Close" onClick={onClose}>×</button>
        </div>

        <div className="sheet-seg" role="tablist">
          <button type="button" role="tab" aria-selected={kind === "external"} onClick={() => setKind("external")}>
            Web URL
          </button>
          <button type="button" role="tab" aria-selected={kind === "internal"} onClick={() => setKind("internal")}>
            Sheet in workbook
          </button>
        </div>

        <label className="sheet-field">
          <span>Display text</span>
          <input type="text" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Optional label" />
        </label>

        {kind === "external" ? (
          <label className="sheet-field">
            <span>Link URL</span>
            <input ref={urlRef} type="text" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com" required />
          </label>
        ) : (
          <div className="sheet-table-dims">
            <label>
              <span>Sheet</span>
              <select value={targetSheet} onChange={(e) => setTargetSheet(e.target.value)}>
                {sheetNames.map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </label>
            <label>
              <span>Cell</span>
              <input ref={urlRef} type="text" value={targetCell} onChange={(e) => setTargetCell(e.target.value)} placeholder="A1" required />
            </label>
          </div>
        )}

        <div className="sheet-dialog-actions">
          {initialLink && (
            <button type="button" className="danger" onClick={onRemove}>
              Remove link
            </button>
          )}
          <span className="ml-auto" />
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary">Apply</button>
        </div>
      </form>
    </div>
  );
}

// ── Conditional Formatting Panel ────────────────────────────────────────────
