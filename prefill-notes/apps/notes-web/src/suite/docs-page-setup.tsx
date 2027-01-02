import { useState, type CSSProperties } from "react";
import { Modal } from "./Modal";

// ── Page Setup types & helpers ──

export type PageSetup = {
  paper: "letter" | "a4" | "legal";
  orientation: "portrait" | "landscape";
  marginTop: number;    // inches
  marginRight: number;  // inches
  marginBottom: number; // inches
  marginLeft: number;   // inches
};

export const DEFAULT_PAGE_SETUP: PageSetup = {
  paper: "letter",
  orientation: "portrait",
  marginTop: 1,
  marginRight: 1,
  marginBottom: 1,
  marginLeft: 1,
};

export const PAPER_SIZES_IN: Record<PageSetup["paper"], { width: number; height: number; label: string; cssSize: string }> = {
  letter: { width: 8.5, height: 11, label: "US Letter (8.5 × 11 in)", cssSize: "8.5in 11in" },
  a4: { width: 210 / 25.4, height: 297 / 25.4, label: "A4 (210 × 297 mm)", cssSize: "210mm 297mm" },
  legal: { width: 8.5, height: 14, label: "Legal (8.5 × 14 in)", cssSize: "8.5in 14in" },
};

const MARGIN_PRESETS: { id: string; label: string; value: number }[] = [
  { id: "normal", label: "Normal (1\")", value: 1 },
  { id: "narrow", label: "Narrow (0.5\")", value: 0.5 },
  { id: "moderate", label: "Moderate (0.75\")", value: 0.75 },
  { id: "wide", label: "Wide (1.25\")", value: 1.25 },
];

export function pageSetupDimensions(ps: PageSetup) {
  const base = PAPER_SIZES_IN[ps.paper] ?? PAPER_SIZES_IN.letter;
  const wIn = ps.orientation === "landscape" ? base.height : base.width;
  const hIn = ps.orientation === "landscape" ? base.width : base.height;
  const dpi = 96;
  return {
    widthPx: Math.round(wIn * dpi),
    heightPx: Math.round(hIn * dpi),
    padTopPx: Math.round(Math.max(0, ps.marginTop) * dpi),
    padRightPx: Math.round(Math.max(0, ps.marginRight) * dpi),
    padBottomPx: Math.round(Math.max(0, ps.marginBottom) * dpi),
    padLeftPx: Math.round(Math.max(0, ps.marginLeft) * dpi),
    contentWidthIn: Math.max(1, wIn - ps.marginLeft - ps.marginRight),
    cssSize: ps.orientation === "landscape" ? `${base.label.startsWith("A4") ? "297mm 210mm" : `${hIn}in ${wIn}in`}` : base.cssSize,
  };
}

export function pageSheetStyle(ps: PageSetup): CSSProperties {
  const d = pageSetupDimensions(ps);
  return {
    "--page-width": `${d.widthPx}px`,
    "--page-min-height": `${d.heightPx}px`,
    "--page-pad-top": `${d.padTopPx}px`,
    "--page-pad-right": `${d.padRightPx}px`,
    "--page-pad-bottom": `${d.padBottomPx}px`,
    "--page-pad-left": `${d.padLeftPx}px`,
  } as CSSProperties;
}

export function PageSetupDialog({
  value,
  onApply,
  onClose,
}: {
  value: PageSetup;
  onApply: (next: PageSetup) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<PageSetup>(value);
  const setMarginAll = (v: number) => setDraft((d) => ({ ...d, marginTop: v, marginRight: v, marginBottom: v, marginLeft: v }));
  const clampMargin = (raw: string) => Math.max(0, Math.min(3, Math.round((parseFloat(raw) || 0) * 100) / 100));

  return (
    <Modal close={onClose} label="Page setup">
      <div className="doc-page-setup">
        <h2>Page setup</h2>
        <div className="doc-ps-group">
          <label htmlFor="doc-ps-paper">Paper size</label>
          <select
            id="doc-ps-paper"
            value={draft.paper}
            onChange={(e) => setDraft((d) => ({ ...d, paper: e.target.value as PageSetup["paper"] }))}
          >
            {(Object.entries(PAPER_SIZES_IN) as [PageSetup["paper"], (typeof PAPER_SIZES_IN)["letter"]][]).map(([id, p]) => (
              <option key={id} value={id}>{p.label}</option>
            ))}
          </select>
        </div>
        <div className="doc-ps-group">
          <span className="doc-ps-label">Orientation</span>
          <div className="doc-ps-row" role="group" aria-label="Orientation">
            {(["portrait", "landscape"] as const).map((o) => (
              <button key={o} type="button" aria-pressed={draft.orientation === o} onClick={() => setDraft((d) => ({ ...d, orientation: o }))}>
                {o === "portrait" ? "Portrait" : "Landscape"}
              </button>
            ))}
          </div>
        </div>
        <div className="doc-ps-group">
          <span className="doc-ps-label">Margins</span>
          <div className="doc-ps-row" role="group" aria-label="Margin presets">
            {MARGIN_PRESETS.map((p) => {
              const active = draft.marginTop === p.value && draft.marginRight === p.value && draft.marginBottom === p.value && draft.marginLeft === p.value;
              return (
                <button key={p.id} type="button" aria-pressed={active} onClick={() => setMarginAll(p.value)}>
                  {p.label}
                </button>
              );
            })}
          </div>
          <div className="doc-ps-margins">
            {(
              [
                ["Top", "marginTop"],
                ["Right", "marginRight"],
                ["Bottom", "marginBottom"],
                ["Left", "marginLeft"],
              ] as const
            ).map(([label, key]) => (
              <label key={key}>
                {label} (in)
                <input
                  type="number"
                  step="0.05"
                  min={0}
                  max={3}
                  value={draft[key]}
                  onChange={(e) => setDraft((d) => ({ ...d, [key]: clampMargin(e.target.value) }))}
                />
              </label>
            ))}
          </div>
        </div>
        <div className="dialog-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="button" className="solid" onClick={() => { onApply(draft); onClose(); }}>
            Apply
          </button>
        </div>
      </div>
    </Modal>
  );
}
