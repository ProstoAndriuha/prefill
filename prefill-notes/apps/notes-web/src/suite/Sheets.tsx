import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { IronCalc, init, darkThemeVariables } from "@ironcalc/workbook";
import { BorderStyle, BorderType, Model, type CellStyle } from "@ironcalc/wasm-xlsx";
import "@ironcalc/workbook/style.css";
import "./sheets-polish.css";
import { animateSortedRows, motionElement, sheetSelectionMotion, useSheetMotion } from "./product-motion";
import { EditorGlyph } from "./EditorGlyph";
import { ChevronIcon } from "./bits";
import {
  addView,
  dataRegionBounds,
  encode,
  initialize,
  openWorkbook,
  populatedCells,
  sheetValues,
  sortRangeInPlace,
  type WorkbookData,
} from "./workbook";
import { col, csv, parseCSV, selectionCsv, selectionSummary } from "./grid";
import { formatNumericCount } from "./sheet-stats";
import { MAX_CHART_CELLS, populatedBlock, readSelection, selectionFromRange, vizFrom, type Selection } from "./viz";
import {
  activeFormulaFunction,
  DEFAULT_FIND_OPTIONS,
  findInWorkbook,
  replaceAllMatches,
  replaceMatch,
  stepNumberFormatDecimals,
  type FindMatch,
  type FindOptions,
} from "./sheets-find";
import { download } from "./storage";
import { selectionPng } from "./selection-png";
import { burstOn } from "../celebrate";
import { usePhone } from "../device";

type ExportFormat = "xlsx" | "csv" | "selection-csv" | "png";

export type SheetsApi = {
  exportFile: (format: ExportFormat) => void;
  addView: (action: "ascending" | "descending" | "matching") => void;
  openVisualize: () => void;
  newSheet: () => void;
};

function palette() {
  const style = getComputedStyle(document.documentElement);
  const token = (name: string) => style.getPropertyValue("--" + name).trim();
  const dark = style.colorScheme === "dark";
  const ink = dark ? token("color-ink") : "#202124",
    paper = dark ? token("color-paper") : "#ffffff",
    side = dark ? token("color-side") : "#f8f9fa",
    line = dark ? token("color-hair") : "#dadce0",
    brand = dark ? "#81c995" : "#188038";
  return {
    ...(dark ? darkThemeVariables : {}),
    "--typography-font-family": token("font-sans"),
    "--typography-font-size": "13px",
    "--palette-common-white": paper,
    "--palette-primary-main": ink,
    "--palette-primary-dark": ink,
    "--palette-primary-light": line,
    "--palette-primary-contrast-text": paper,
    "--palette-surface-elevated": paper,
    "--palette-surface-elevated-border": line,
    "--palette-input-background": paper,
    "--palette-input-border": line,
    "--palette-sheet-header-background": side,
    "--palette-sheet-header-corner-background": side,
    "--palette-sheet-header-text-color": token("color-muted"),
    "--palette-sheet-header-border-color": line,
    "--palette-sheet-header-selected-background": brand,
    "--palette-sheet-header-full-selected-background": brand,
    "--palette-sheet-header-selected-color": dark ? "#202124" : "#ffffff",
    "--palette-sheet-grid-color": line,
    "--palette-sheet-default-text-color": ink,
    "--palette-sheet-outline-color": ink,
    "--palette-sheet-outline-editing-color": ink,
    "--palette-sheet-outline-background-color": dark ? "#81c99522" : "#18803812",
    "--palette-sheet-default-cell-font-family": token("font-sans"),
    "--palette-sheet-header-font": "12px " + token("font-sans"),
  };
}

/**
 * Keep `<IronCalc>` mounted across edits, formatting, undo/redo, sheet actions,
 * and autosaves. Incrementing `redraw` supplies a new shallow theme reference so
 * IronCalc repaints its canvas, formula bar, and sheet tabs with zero remount flicker.
 */
const Canvas = memo(function Canvas({ model, redraw = 0, canEdit = true }: { model: Model; redraw?: number; canEdit?: boolean }) {
  const [root, mount] = useState<HTMLDivElement | null>(null);
  const [theme, setTheme] = useState(palette);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(palette()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-accent"] });
    return () => observer.disconnect();
  }, []);
  const themeVars = useMemo(() => ({ ...theme }), [theme, redraw]);
  return (
    <div ref={mount} className="sheet-canvas">
      {root && <IronCalc model={model} rootContainer={root} themeVariables={themeVars} canEdit={canEdit} />}
    </div>
  );
});

const NUMBER_FORMATS = [
  { id: "general", label: "General", sample: "1000.12", fmt: "general" },
  { id: "number", label: "Plain number", sample: "1,000.12", fmt: "#,##0.00" },
  { id: "usd", label: "Currency USD", sample: "$1,000.12", fmt: '"$"#,##0.00' },
  { id: "eur", label: "Currency EUR", sample: "€1,000.12", fmt: '"€"#,##0.00' },
  { id: "gbp", label: "Currency GBP", sample: "£1,000.12", fmt: '"£"#,##0.00' },
  { id: "inr", label: "Currency INR", sample: "₹1,000.12", fmt: '"₹"#,##0.00' },
  { id: "accounting", label: "Accounting", sample: "$ (1,000.12)", fmt: '_($* #,##0.00_);_($* (#,##0.00);_($* "-"??_);_(@_)' },
  { id: "percent", label: "Percent", sample: "10.12%", fmt: "0.00%" },
  { id: "date-iso", label: "Date (ISO)", sample: "2026-12-30", fmt: "yyyy-mm-dd" },
  { id: "date-short", label: "Short Date", sample: "12/30/2026", fmt: "mm/dd/yyyy" },
  { id: "time", label: "Time", sample: "14:30:00", fmt: "hh:mm:ss" },
  { id: "scientific", label: "Scientific", sample: "1.00E+03", fmt: "0.00E+00" },
] as const;

const FMT = { general: "general", currency: '"$"#,##0.00', percent: "0.00%" };

// Google-Sheets-style 10×8 color palette
const COLOR_PALETTE = [
  "#000000", "#434343", "#666666", "#999999", "#b7b7b7", "#cccccc", "#d9d9d9", "#efefef", "#f3f3f3", "#ffffff",
  "#980000", "#ff0000", "#ff9900", "#ffff00", "#00ff00", "#00ffff", "#4a86e8", "#0000ff", "#9900ff", "#ff00ff",
  "#e6b8af", "#f4cccc", "#fce5cd", "#fff2cc", "#d9ead3", "#d0e0e3", "#c9daf8", "#cfe2f3", "#d9d2e9", "#ead1dc",
  "#dd7e6b", "#ea9999", "#f9cb9c", "#ffe599", "#b6d7a8", "#a2c4c9", "#a4c2f4", "#9fc5e8", "#b4a7d6", "#d5a6bd",
  "#cc4125", "#e06666", "#f6b26b", "#ffd966", "#93c47d", "#76a5af", "#6d9eeb", "#6fa8dc", "#8e7cc3", "#c27ba0",
  "#a61c00", "#cc0000", "#e69138", "#f1c232", "#6aa84f", "#45818e", "#3c78d8", "#3d85c6", "#674ea7", "#a64d79",
  "#85200c", "#990000", "#b45f06", "#bf9000", "#38761d", "#134f5c", "#1155cc", "#0b5394", "#351c75", "#741b47",
  "#5b0f00", "#660000", "#783f04", "#7f6000", "#274e13", "#0c343d", "#1c4587", "#073763", "#20124d", "#4c1130",
];

function area(model: Model) {
  const v = model.getSelectedView();
  const [r1, c1, r2, c2] = v.range;
  return {
    sheet: v.sheet,
    row: Math.min(r1, r2),
    column: Math.min(c1, c2),
    width: Math.abs(c2 - c1) + 1,
    height: Math.abs(r2 - r1) + 1,
  };
}

async function downloadSelection(book: Model, format: "selection-csv" | "png", fail: (message: string) => void) {
  try {
    const range = area(book);
    const name = book.getWorksheetsProperties()[range.sheet].name;
    if (format === "selection-csv") {
      download(name + "-selection.csv", new Blob([selectionCsv(book, range)], { type: "text/csv" }));
      return;
    }
    const theme = palette();
    const png = await selectionPng(book, range, {
      paper: theme["--palette-common-white"],
      ink: theme["--palette-sheet-default-text-color"],
      grid: theme["--palette-sheet-grid-color"],
      family: theme["--typography-font-family"] || "sans-serif",
    });
    download(name + ".png", png);
  } catch (error) {
    if (error instanceof RangeError) fail(error.message);
    else if (format === "selection-csv") fail("Could not save this selection as CSV. Try a smaller range.");
    else fail("Could not save this selection as a PNG. Try a smaller range.");
  }
}

const IS_MAC = typeof navigator !== "undefined" && /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent);
const MOD_KEY = IS_MAC ? "⌘" : "Ctrl+";
const SHIFT_MOD_KEY = IS_MAC ? "⇧⌘" : "Ctrl+Shift+";

const QUICK_FUNCTIONS = [
  { name: "SUM", hint: "Add numbers", aggregate: true },
  { name: "AVERAGE", hint: "Mean value", aggregate: true },
  { name: "COUNT", hint: "Count numbers", aggregate: true },
  { name: "MAX", hint: "Largest value", aggregate: true },
  { name: "MIN", hint: "Smallest value", aggregate: true },
  { name: "IF", hint: "Conditional", aggregate: false },
  { name: "VLOOKUP", hint: "Vertical lookup", aggregate: false },
  { name: "XLOOKUP", hint: "Modern lookup", aggregate: false },
] as const;

function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function resolveColorSafe(model: Model, color: CellStyle["font"]["color"]): string {
  if (!color) return "";
  try {
    return model.resolveColor(color) || (typeof color === "string" ? color : "");
  } catch {
    return typeof color === "string" ? color : "";
  }
}

function resolveFillColor(model: Model, fill: CellStyle["fill"] | undefined): string {
  if (!fill) return "";
  const raw = fill as {
    color?: CellStyle["font"]["color"];
    bg_color?: CellStyle["font"]["color"];
    fg_color?: CellStyle["font"]["color"];
  };
  return resolveColorSafe(model, raw.color ?? raw.bg_color ?? raw.fg_color);
}

function AlignGlyph({ kind }: { kind: "left" | "center" | "right" | "top" | "middle" | "bottom" }) {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
      {kind === "left" && (
        <>
          <line x1="2" y1="3.5" x2="14" y2="3.5" />
          <line x1="2" y1="6.5" x2="10" y2="6.5" />
          <line x1="2" y1="9.5" x2="13" y2="9.5" />
          <line x1="2" y1="12.5" x2="8.5" y2="12.5" />
        </>
      )}
      {kind === "center" && (
        <>
          <line x1="2" y1="3.5" x2="14" y2="3.5" />
          <line x1="4" y1="6.5" x2="12" y2="6.5" />
          <line x1="2.5" y1="9.5" x2="13.5" y2="9.5" />
          <line x1="5" y1="12.5" x2="11" y2="12.5" />
        </>
      )}
      {kind === "right" && (
        <>
          <line x1="2" y1="3.5" x2="14" y2="3.5" />
          <line x1="6" y1="6.5" x2="14" y2="6.5" />
          <line x1="3" y1="9.5" x2="14" y2="9.5" />
          <line x1="7.5" y1="12.5" x2="14" y2="12.5" />
        </>
      )}
      {kind === "top" && (
        <>
          <line x1="2.5" y1="2.5" x2="13.5" y2="2.5" />
          <path d="M8 13.5V5.5M5 8.5l3-3 3 3" />
        </>
      )}
      {kind === "middle" && (
        <>
          <line x1="2.5" y1="8" x2="13.5" y2="8" strokeDasharray="1.5 2" />
          <path d="M8 2v4M5.75 3.75 8 6l2.25-2.25M8 14v-4M5.75 12.25 8 10l2.25 2.25" />
        </>
      )}
      {kind === "bottom" && (
        <>
          <line x1="2.5" y1="13.5" x2="13.5" y2="13.5" />
          <path d="M8 2.5v8M5 7.5l3 3 3-3" />
        </>
      )}
    </svg>
  );
}

function styleOf(model: Model) {
  try {
    const v = model.getSelectedView();
    return model.getCellStyle(v.sheet, v.row, v.column);
  } catch {
    return null;
  }
}

const address = (s: Selection) => (s.single ? `${col(s.left - 1)}${s.top}` : `${col(s.left - 1)}${s.top}:${col(s.right - 1)}${s.bottom}`);

const SUMMARY_ROW = /^(grand\s+)?(total|totals|subtotal|subtotals|sum|balance|net)\b/i;
const numericText = (v: string) => /^[\s$€£¥₹]?[-+(]?[\d,.]+[)%]?$/.test(v.trim());
/** A summary row (Total, Subtotal…) is shown apart from the records it adds up. */
function isSummaryRow(r: number, cell: (r: number, c: number) => string, cols: number): boolean {
  const first = cell(r, 1).trim();
  if (SUMMARY_ROW.test(first)) return true;
  if (first) return false;
  const rest = Array.from({ length: cols - 1 }, (_, c) => cell(r, c + 2).trim()).filter(Boolean);
  return rest.length >= 2 && rest.every(numericText);
}

// ── formula assistant dictionary

const FORMULAS: Record<string, { syntax: string; about: string; example: string }> = {
  SUM: { syntax: "SUM(number1, [number2], …)", about: "Adds all the numbers in a range or list of values.", example: "=SUM(B2:B6)" },
  AVERAGE: { syntax: "AVERAGE(number1, [number2], …)", about: "Returns the arithmetic mean of its numeric arguments.", example: "=AVERAGE(B2:B6)" },
  COUNT: { syntax: "COUNT(value1, [value2], …)", about: "Counts how many cells contain numbers.", example: "=COUNT(B2:B6)" },
  COUNTA: { syntax: "COUNTA(value1, [value2], …)", about: "Counts non-empty cells.", example: "=COUNTA(A2:A20)" },
  COUNTIF: { syntax: "COUNTIF(range, criteria)", about: "Counts cells in a range that meet a condition.", example: '=COUNTIF(E2:E20,"Paid")' },
  SUMIF: { syntax: "SUMIF(range, criteria, [sum_range])", about: "Adds the cells that meet a condition.", example: '=SUMIF(E2:E20,"Paid",D2:D20)' },
  MIN: { syntax: "MIN(number1, [number2], …)", about: "Returns the smallest number.", example: "=MIN(B2:B6)" },
  MAX: { syntax: "MAX(number1, [number2], …)", about: "Returns the largest number.", example: "=MAX(B2:B6)" },
  IF: { syntax: "IF(logical_test, value_if_true, value_if_false)", about: "Returns one value when a condition is true and another when it is false.", example: '=IF(D2>0,"Over","OK")' },
  ROUND: { syntax: "ROUND(number, num_digits)", about: "Rounds a number to a chosen number of digits.", example: "=ROUND(C2/B2,2)" },
  TODAY: { syntax: "TODAY()", about: "Returns today's date. It updates when the workbook is opened.", example: "=TODAY()" },
  NOW: { syntax: "NOW()", about: "Returns the current date and time.", example: "=NOW()" },
  VLOOKUP: { syntax: "VLOOKUP(lookup_value, table_array, col_index, [range_lookup])", about: "Looks up a value in the first column of a table and returns a value from another column in the same row.", example: "=VLOOKUP(A2,Rates!A:B,2,FALSE)" },
  XLOOKUP: { syntax: "XLOOKUP(lookup_value, lookup_array, return_array, [if_not_found])", about: "Searches a range for a match and returns the corresponding item from a second range.", example: '=XLOOKUP(A2,D2:D20,E2:E20,"Not found")' },
  SORT: { syntax: "SORT(array, [sort_index], [sort_order], [by_col])", about: "Returns a sorted copy of a range. Linked sheets use this so rows update when the source changes.", example: "=SORT(A2:D20,2,-1)" },
  FILTER: { syntax: "FILTER(array, include, [if_empty])", about: "Returns the rows of a range that meet a condition.", example: '=FILTER(A2:D20,E2:E20="Paid","No matches")' },
  PMT: { syntax: "PMT(rate, nper, pv, [fv], [type])", about: "Calculates the regular payment for a loan or savings plan.", example: "=PMT(0.05/12,36,-12000)" },
};

function formulaHelp(text: string): { fn?: string; info?: { syntax: string; about: string; example: string }; names: string[] } | null {
  if (!/^\s*=/.test(text)) return null;
  const name = activeFormulaFunction(text);
  return { fn: name ?? undefined, info: name ? FORMULAS[name] : undefined, names: Object.keys(FORMULAS).slice(0, 8) };
}

function similarSheetGroups(names: string[]): { index: number; name: string }[][] {
  const map = new Map<string, { index: number; name: string }[]>();
  names.forEach((name, index) => {
    const key = name.toLowerCase().replace(/[^a-z0-9]/g, "");
    map.set(key, [...(map.get(key) ?? []), { index, name }]);
  });
  return [...map.values()].filter((g) => g.length > 1);
}

// ── Color palette popover component

function ColorPopover({
  label,
  current,
  resetLabel,
  onPick,
  alignRight,
}: {
  label: string;
  current: string;
  resetLabel: string;
  onPick: (hex: string) => void;
  alignRight?: boolean;
}) {
  const [hex, setHex] = useState(current || "#1a73e8");
  return (
    <div className={`sheet-pop${alignRight ? " sheet-pop-right" : ""}`} role="dialog" aria-label={label}>
      <div className="sheet-pop-label">{label}</div>
      <button type="button" className="sheet-color-reset" onClick={() => onPick("")}>
        {resetLabel}
      </button>
      <div className="sheet-color-grid">
        {COLOR_PALETTE.map((c) => (
          <button
            key={c}
            type="button"
            className="sheet-swatch"
            style={{ background: c }}
            title={c}
            aria-label={c}
            aria-pressed={current.toLowerCase() === c.toLowerCase()}
            onClick={() => onPick(c)}
          />
        ))}
      </div>
      <div className="sheet-color-custom">
        <input
          type="color"
          aria-label="Custom color picker"
          value={/^#[0-9a-f]{6}$/i.test(hex) ? hex : "#000000"}
          onChange={(e) => setHex(e.target.value)}
        />
        <input
          type="text"
          aria-label="Custom hex color"
          value={hex}
          placeholder="#RRGGBB"
          onChange={(e) => setHex(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && /^#[0-9a-f]{6}$/i.test(hex.trim())) onPick(hex.trim());
          }}
        />
        <button
          type="button"
          onClick={() => {
            const clean = hex.trim().startsWith("#") ? hex.trim() : `#${hex.trim()}`;
            if (/^#[0-9a-f]{6}$/i.test(clean)) onPick(clean);
          }}
        >
          Apply
        </button>
      </div>
    </div>
  );
}

// ── Visualize panel: multi-series charts, Pie/Donut, progress, heatmap, sparkline, status

const VIZ_TYPES = [
  ["bar", "Bar chart"],
  ["line", "Line chart"],
  ["pie", "Pie / Donut"],
  ["progress", "Progress tracker"],
  ["heatmap", "Heatmap"],
  ["sparkline", "Sparkline"],
  ["status", "Status chips"],
] as const;
type VizType = (typeof VIZ_TYPES)[number][0];

function arcPath(cx: number, cy: number, rOuter: number, rInner: number, startAngle: number, endAngle: number): string {
  const large = endAngle - startAngle > Math.PI ? 1 : 0;
  const x1 = cx + rOuter * Math.cos(startAngle);
  const y1 = cy + rOuter * Math.sin(startAngle);
  const x2 = cx + rOuter * Math.cos(endAngle);
  const y2 = cy + rOuter * Math.sin(endAngle);
  const x3 = cx + rInner * Math.cos(endAngle);
  const y3 = cy + rInner * Math.sin(endAngle);
  const x4 = cx + rInner * Math.cos(startAngle);
  const y4 = cy + rInner * Math.sin(startAngle);
  return `M ${x1} ${y1} A ${rOuter} ${rOuter} 0 ${large} 1 ${x2} ${y2} L ${x3} ${y3} A ${rInner} ${rInner} 0 ${large} 0 ${x4} ${y4} Z`;
}

function Visualize({ sel, suggested, onClose, onSelectData }: { sel: Selection; suggested?: boolean; onClose: () => void; onSelectData?: () => void }) {
  const data = useMemo(() => (sel.tooLarge ? null : vizFrom(sel)), [sel]);
  const numeric = data !== null && data.values.length > 0;
  const [type, setType] = useState<VizType>(() => (numeric ? "bar" : "status"));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);
  if (data === null) {
    return (
      <div className="viz-panel" role="dialog" aria-modal="true" aria-label="Visualize selection">
        <div className="viz-head">
          <div className="min-w-0">
            <div>
              <strong className="text-[14px]">Visualize</strong>
              {!suggested && <span className="ml-2 font-mono text-[11.5px] text-muted">{address(sel)}</span>}
            </div>
            {suggested && <span className="font-mono text-[10.5px] text-muted">Suggested from the data around your cursor</span>}
          </div>
          <button type="button" aria-label="Close Visualize" onClick={onClose} className="size-8 text-lg">
            ×
          </button>
        </div>
        <div className="viz-body">
          <div className="viz-status">
            <div className="viz-need-data">
              <p>
                {suggested
                  ? `The data around your cursor exceeds the ${MAX_CHART_CELLS.toLocaleString()}-cell chart limit. Select a smaller range to draw one.`
                  : `This range has ${sel.total.toLocaleString()} cells. Charts can read up to ${MAX_CHART_CELLS.toLocaleString()} cells. Select a smaller range to draw one.`}
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }
  const allValues = data.series.length ? data.series.flatMap((s) => s.values) : data.values;
  const max = Math.max(1, ...allValues.map((v) => Math.abs(v)));
  const min = Math.min(0, ...allValues);
  const W = 540,
    H = 236,
    padL = 48,
    padB = 34,
    padT = 14,
    padR = 12;
  const plotW = W - padL - padR,
    plotH = H - padT - padB;
  const scaleY = (v: number) => padT + plotH - ((v - min) / (max - min || 1)) * plotH;
  const chartPalette = ["#E6BE58", "#E89570", "#69BE89", "#72A8E8", "#A48BEA", "#4DC5B1"];
  const catCount = Math.max(1, data.values.length);
  const seriesList = data.series.length ? data.series : [{ name: "Value", values: data.values }];
  const pieValues = data.values.map((v) => Math.max(0, Math.abs(v)));
  const pieTotal = pieValues.reduce((a, b) => a + b, 0);
  let pieAngle = -Math.PI / 2;

  return (
    <div className="viz-panel" role="dialog" aria-modal="true" aria-label="Visualize selection">
      <div className="viz-head">
        <div className="min-w-0">
          <div>
            <strong className="text-[14px]">Visualize</strong>
            <span className="ml-2 font-mono text-[11.5px] text-muted">{address(sel)}</span>
          </div>
          {suggested && <span className="font-mono text-[10.5px] text-muted">Suggested from the data around your cursor</span>}
        </div>
        <button type="button" aria-label="Close Visualize" onClick={onClose} className="size-8 text-lg">
          ×
        </button>
      </div>
      <div className="viz-tabs" role="tablist" aria-label="Visualization type">
        {VIZ_TYPES.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={type === id}
            disabled={!numeric && id !== "status"}
            title={!numeric && id !== "status" ? "Needs numbers — select a range that includes numeric cells" : undefined}
            onClick={() => setType(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="viz-body">
        {!numeric ? (
          <div className="viz-status">
            {(data.texts.length ? data.texts : sel.cells.map((c) => c.text)).filter(Boolean).slice(0, 14).map((t, i) => (
              <span key={i} className="viz-chip" style={{ borderColor: chartPalette[i % chartPalette.length] }}>
                <i style={{ background: chartPalette[i % chartPalette.length] }} />
                {t}
              </span>
            ))}
            {!data.texts.length && <p className="preview-note">Select a range with numbers to see charts, progress bars and heatmaps.</p>}
            <div className="viz-need-data">
              <p>Bar, line, pie, progress, heatmap and sparkline need numbers. Text-only ranges work with Status chips.</p>
              {onSelectData && (
                <button type="button" className="viz-select-data" onClick={onSelectData}>
                  Select data
                </button>
              )}
            </div>
          </div>
        ) : type === "bar" ? (
          <svg key="bar" viewBox={`0 0 ${W} ${H}`} className="viz-svg" role="img" aria-label="Bar chart preview">
            {[0, 0.5, 1].map((t) => {
              const v = min + (max - min) * t;
              const y = scaleY(v);
              return (
                <g key={t}>
                  <line x1={padL} x2={W - padR} y1={y} y2={y} stroke="var(--color-hair)" strokeDasharray="2 3" />
                  <text x={padL - 6} y={y + 3} textAnchor="end" className="viz-axis">
                    {Math.abs(v) >= 1000 ? Math.round(v / 100) / 10 + "k" : Math.round(v * 100) / 100}
                  </text>
                </g>
              );
            })}
            <line x1={padL} x2={W - padR} y1={scaleY(0)} y2={scaleY(0)} stroke="var(--color-ink)" strokeOpacity={0.35} />
            {data.labels.map((label, ci) => {
              const groupW = plotW / catCount;
              const multi = seriesList.length > 1;
              const innerGap = multi ? 2 : 0;
              const usableW = Math.max(8, groupW - 10);
              const bw = Math.max(4, Math.min(44, (usableW - innerGap * (seriesList.length - 1)) / seriesList.length));
              const totalBarsW = bw * seriesList.length + innerGap * (seriesList.length - 1);
              const startX = padL + ci * groupW + (groupW - totalBarsW) / 2;
              return (
                <g key={ci}>
                  {seriesList.map((ser, si) => {
                    const v = ser.values[ci] ?? 0;
                    const y = scaleY(Math.max(0, v));
                    const h = Math.max(1, Math.abs(scaleY(v) - scaleY(0)));
                    const fill = multi ? chartPalette[si % chartPalette.length] : chartPalette[ci % chartPalette.length];
                    return (
                      <rect
                        key={si}
                        x={startX + si * (bw + innerGap)}
                        y={Math.min(y, scaleY(0))}
                        width={bw}
                        height={h}
                        style={{ animationDelay: `${Math.min(180, si * 55 + ci * 12)}ms` }}
                        fill={fill}
                        stroke="var(--color-ink)"
                      >
                        <title>{`${label} — ${ser.name}: ${v}`}</title>
                      </rect>
                    );
                  })}
                  <text x={padL + (ci + 0.5) * groupW} y={H - padB + 15} textAnchor="middle" className="viz-axis">
                    <title>{label ?? ""}</title>
                    {label && label.length > 14 ? `${label.slice(0, 13)}…` : (label ?? "")}
                  </text>
                </g>
              );
            })}
          </svg>
        ) : type === "line" || type === "sparkline" ? (
          <svg key={type} viewBox={type === "sparkline" ? `0 0 ${W} 90` : `0 0 ${W} ${H}`} className="viz-svg" role="img" aria-label="Line chart preview">
            {type === "line" &&
              [0, 0.5, 1].map((t) => {
                const v = min + (max - min) * t;
                const y = scaleY(v);
                return (
                  <g key={t}>
                    <line x1={padL} x2={W - padR} y1={y} y2={y} stroke="var(--color-hair)" strokeDasharray="2 3" />
                    <text x={padL - 6} y={y + 3} textAnchor="end" className="viz-axis">
                      {Math.abs(v) >= 1000 ? Math.round(v / 100) / 10 + "k" : Math.round(v * 100) / 100}
                    </text>
                  </g>
                );
              })}
            {(type === "sparkline" ? [seriesList[0]] : seriesList).map((ser, si) => {
              const stroke = seriesList.length > 1 ? chartPalette[si % chartPalette.length] : "var(--color-ink)";
              const pts = ser.values.map((v, i) => {
                const x = padL + (ser.values.length === 1 ? plotW / 2 : (i / (ser.values.length - 1)) * plotW);
                const y = type === "sparkline" ? 70 - ((v - min) / (max - min || 1)) * 55 : scaleY(v);
                return { x, y, v };
              });
              return (
                <g key={si}>
                  <polyline pathLength={1} fill="none" stroke={stroke} strokeWidth={2.2} points={pts.map((p) => `${p.x},${p.y}`).join(" ")} />
                  {pts.map((p, i) => (
                    <circle key={i} cx={p.x} cy={p.y} r={3.2} fill={stroke} stroke="var(--color-ink)">
                      <title>{`${data.labels[i]} — ${ser.name}: ${p.v}`}</title>
                    </circle>
                  ))}
                </g>
              );
            })}
            {type === "line" &&
              data.labels.map((label, i) => {
                const x = padL + (catCount === 1 ? plotW / 2 : (i / (catCount - 1)) * plotW);
                return (
                  <text key={i} x={x} y={H - padB + 15} textAnchor="middle" className="viz-axis">
                    <title>{label ?? ""}</title>
                    {label && label.length > 14 ? `${label.slice(0, 13)}…` : (label ?? "")}
                  </text>
                );
              })}
          </svg>
        ) : type === "pie" ? (
          <div className="viz-pie-wrap">
            <svg viewBox="0 0 210 210" className="viz-pie-svg" role="img" aria-label="Pie donut chart preview">
              {pieTotal <= 0 ? (
                <circle cx={105} cy={105} r={82} fill="var(--color-side)" stroke="var(--color-hair)" />
              ) : (
                pieValues.map((v, i) => {
                  const slice = (v / pieTotal) * Math.PI * 2;
                  if (slice <= 0) return null;
                  const start = pieAngle;
                  const end = pieAngle + (slice >= Math.PI * 2 ? Math.PI * 2 - 0.0001 : slice);
                  pieAngle += slice;
                  return (
                    <path
                      key={i}
                      d={arcPath(105, 105, 90, 48, start, end)}
                      fill={chartPalette[i % chartPalette.length]}
                      stroke="var(--color-paper)"
                      strokeWidth={1.5}
                    >
                      <title>{`${data.labels[i]}: ${data.values[i]} (${Math.round((v / pieTotal) * 1000) / 10}%)`}</title>
                    </path>
                  );
                })
              )}
              <text x={105} y={102} textAnchor="middle" className="viz-pie-total">
                {Math.abs(pieTotal) >= 1000 ? `${Math.round(pieTotal / 100) / 10}k` : Math.round(pieTotal * 100) / 100}
              </text>
              <text x={105} y={117} textAnchor="middle" className="viz-pie-sub">
                Total
              </text>
            </svg>
            <div className="viz-pie-legend">
              {data.labels.map((label, i) => {
                const v = pieValues[i] ?? 0;
                const pct = pieTotal > 0 ? Math.round((v / pieTotal) * 1000) / 10 : 0;
                return (
                  <div key={i} className="viz-pie-legend-item">
                    <i style={{ background: chartPalette[i % chartPalette.length] }} />
                    <span title={label}>{label}</span>
                    <b>{pct}%</b>
                  </div>
                );
              })}
            </div>
          </div>
        ) : type === "progress" ? (
          <div className="viz-progress">
            {data.values.map((v, i) => (
              <div key={i} className="viz-progress-row">
                <span className="w-28 truncate font-mono text-[11.5px]">{data.labels[i]}</span>
                <span className="viz-bar">
                  <i style={{ width: `${Math.max(2, Math.min(100, (Math.abs(v) / max) * 100))}%`, background: chartPalette[i % chartPalette.length] }} />
                </span>
                <span className="w-20 text-right font-mono text-[11.5px]">{Math.round((Math.abs(v) / max) * 100)}%</span>
              </div>
            ))}
          </div>
        ) : type === "heatmap" ? (
          <div className="viz-heatmap" style={{ gridTemplateColumns: `repeat(${Math.min(6, data.values.length)}, minmax(48px, 1fr))` }}>
            {data.values.map((v, i) => {
              const t = Math.abs(v) / max;
              return (
                <div key={i} style={{ background: `color-mix(in srgb, ${chartPalette[i % chartPalette.length]} ${Math.round(18 + t * 70)}%, var(--color-paper))` }} title={`${data.labels[i]}: ${v}`}>
                  <b>{Math.round(v * 100) / 100}</b>
                  <span>{data.labels[i]?.slice(0, 9)}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="viz-status">
            {data.labels.map((label, i) => (
              <span key={i} className="viz-chip" style={{ borderColor: chartPalette[i % chartPalette.length] }}>
                <i style={{ background: chartPalette[i % chartPalette.length] }} />
                {label} · {data.values[i] ?? ""}
              </span>
            ))}
          </div>
        )}
        {numeric && data.series.length > 1 && (type === "bar" || type === "line") && (
          <div className="viz-legend">
            {data.series.map((s, i) => (
              <span key={s.name}>
                <i style={{ background: chartPalette[i % chartPalette.length] }} />
                {s.name}: {Math.round(s.values.reduce((a, b) => a + b, 0) * 100) / 100}
              </span>
            ))}
          </div>
        )}
        <p className="preview-note">
          {type === "bar" || type === "line"
            ? "Recommended for comparing values across categories."
            : type === "pie"
              ? "Shows each category's share of the total."
              : type === "progress"
                ? "Best for targets and completion."
                : type === "heatmap"
                  ? "Shows concentration at a glance."
                  : type === "sparkline"
                    ? "A compact trend for dashboards."
                    : "Quick status summary of the selected rows."}
        </p>
      </div>
    </div>
  );
}

// ── mobile records & form views

function MobileRecords({ model, tick, onChanged }: { model: Model; tick: number; onChanged: () => void }) {
  const sheet = model.getSelectedSheet();
  const values = useMemo(() => sheetValues(model, sheet), [model, sheet, tick]);
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  let rowsN = 1,
    colsN = 1;
  for (const k in values) {
    const m = /^([A-Z]+)(\d+)$/.exec(k);
    if (!m) continue;
    let c = 0;
    for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64;
    rowsN = Math.max(rowsN, Number(m[2]));
    colsN = Math.max(colsN, c);
  }
  const cell = (r: number, c: number) => values[col(c - 1) + r] ?? "";
  const headers = Array.from({ length: colsN }, (_, c) => cell(1, c + 1));
  const records: number[] = [];
  const summaryRows: number[] = [];
  for (let r = 2; r <= rowsN; r++)
    if (Array.from({ length: colsN }, (_, c) => cell(r, c + 1)).some((v) => v !== "")) (isSummaryRow(r, cell, colsN) ? summaryRows : records).push(r);
  const startEdit = (r: number) => {
    const d: Record<string, string> = {};
    for (let c = 1; c <= colsN; c++) d[col(c - 1)] = r <= rowsN ? cell(r, c) : "";
    setDraft(d);
    setEditing(r);
  };
  const save = (r: number) => {
    for (let c = 1; c <= colsN; c++) {
      const next = draft[col(c - 1)] ?? "";
      if (next !== cell(r, c)) model.setUserInput(sheet, r, c, next);
    }
    setEditing(null);
    onChanged();
  };
  const addRow = () => {
    const r = Math.max(2, rowsN + 1);
    startEdit(r);
  };
  if (colsN < 2) return <div className="mobile-records"><p className="preview-note p-4">Add a header row and some data to see record cards.</p></div>;
  return (
    <div className="mobile-records">
      <div className="mobile-records-head">
        <span className="font-mono text-[11.5px] text-muted">{records.length} records · {model.getWorksheetsProperties()[sheet]?.name}</span>
        <button type="button" className="solid h-8 px-3 text-[12.5px]" onClick={addRow}>
          ＋ Add record
        </button>
      </div>
      {editing !== null && !records.includes(editing) && (
        <div className="record-card record-card-new">
          <div className="record-card-head"><strong>New record</strong><span className="font-mono text-[11px] text-muted">row {editing}</span></div>
          <div className="record-fields">
            {headers.map((h, i) => (
              <label key={i}>
                <span>{h || col(i)}</span>
                <input value={draft[col(i)] ?? ""} onChange={(e) => setDraft({ ...draft, [col(i)]: e.target.value })} placeholder={h || col(i)} />
              </label>
            ))}
          </div>
          <div className="record-card-actions">
            <button type="button" className="h-9 border border-ink px-3" onClick={() => setEditing(null)}>Cancel</button>
            <button type="button" className="solid h-9 px-4" onClick={() => save(editing)}>Save record</button>
          </div>
        </div>
      )}
      {records.map((r) => {
        const title = cell(r, 1) || `Row ${r}`;
        const isEditing = editing === r;
        return (
          <div key={r} className="record-card">
            <div className="record-card-head">
              <strong className="truncate">{title}</strong>
              <span className="font-mono text-[11px] text-muted">row {r}</span>
            </div>
            {isEditing ? (
              <>
                <div className="record-fields">
                  {headers.map((h, i) => (
                    <label key={i}>
                      <span>{h || col(i)}</span>
                      <input value={draft[col(i)] ?? ""} onChange={(e) => setDraft({ ...draft, [col(i)]: e.target.value })} />
                    </label>
                  ))}
                </div>
                <div className="record-card-actions">
                  <button type="button" className="h-9 border border-ink px-3" onClick={() => setEditing(null)}>Cancel</button>
                  <button type="button" className="solid h-9 px-4" onClick={() => save(r)}>Save</button>
                </div>
              </>
            ) : (
              <>
                <dl className="record-pairs">
                  {headers.slice(1).map((h, i) => (
                    <div key={i}>
                      <dt>{h || col(i + 1)}</dt>
                      <dd>{cell(r, i + 2) || "—"}</dd>
                    </div>
                  ))}
                </dl>
                <button type="button" className="record-edit" onClick={() => startEdit(r)}>Edit record</button>
              </>
            )}
          </div>
        );
      })}
      {summaryRows.length > 0 && (
        <section className="record-summary" aria-label="Summary rows">
          <h3 className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted">Summary</h3>
          {summaryRows.map((r) => (
            <div key={r} className="record-summary-row">
              <strong>{cell(r, 1) || "Total"}</strong>
              <dl>
                {headers.slice(1).map((h, i) =>
                  cell(r, i + 2) !== "" ? (
                    <div key={i}>
                      <dt>{h || col(i + 1)}</dt>
                      <dd>{cell(r, i + 2)}</dd>
                    </div>
                  ) : null,
                )}
              </dl>
            </div>
          ))}
        </section>
      )}
      {records.length === 0 && summaryRows.length === 0 && <p className="preview-note p-4">Nothing to show yet. Add a record to get started.</p>}
    </div>
  );
}

function MobileForm({ model, tick, onChanged }: { model: Model; tick: number; onChanged: () => void }) {
  const sheet = model.getSelectedSheet();
  const values = useMemo(() => sheetValues(model, sheet), [model, sheet, tick]);
  let rowsN = 1,
    colsN = 1;
  for (const k in values) {
    const m = /^([A-Z]+)(\d+)$/.exec(k);
    if (!m) continue;
    let c = 0;
    for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64;
    rowsN = Math.max(rowsN, Number(m[2]));
    colsN = Math.max(colsN, c);
  }
  const cell = (r: number, c: number) => values[col(c - 1) + r] ?? "";
  const headers = Array.from({ length: colsN }, (_, c) => cell(1, c + 1));
  const records: number[] = [];
  for (let r = 2; r <= rowsN; r++)
    if (Array.from({ length: colsN }, (_, c) => cell(r, c + 1)).some((v) => v !== "") && !isSummaryRow(r, cell, colsN)) records.push(r);
  const [index, setIndex] = useState<number | "new">(records[0] ?? "new");
  const [form, setForm] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState("");
  useEffect(() => {
    const next: Record<string, string> = {};
    for (let c = 1; c <= colsN; c++) next[col(c - 1)] = index === "new" ? "" : cell(index, c);
    setForm(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, sheet, model]);
  const current = index === "new" ? Math.max(2, rowsN + 1) : index;
  const pos = index === "new" ? records.length : records.indexOf(index);
  const save = () => {
    for (let c = 1; c <= colsN; c++) {
      const value = form[col(c - 1)] ?? "";
      if (value !== cell(current, c)) model.setUserInput(sheet, current, c, value);
    }
    setSaved(index === "new" ? `Added as row ${current}` : `Saved row ${current}`);
    requestAnimationFrame(() => motionElement(document.querySelector(".mobile-form .record-form"), "save"));
    if (index === "new") setIndex(current);
    onChanged();
  };
  return (
    <div className="mobile-records mobile-form">
      <div className="mobile-records-head">
        <div className="flex items-center gap-1.5">
          <button type="button" className="h-8 border border-ink px-2.5" aria-label="Previous record" disabled={index === "new" ? records.length === 0 : pos <= 0} onClick={() => { const p = index === "new" ? records.length - 1 : pos - 1; if (p >= 0) setIndex(records[p]); }}>‹</button>
          <span className="font-mono text-[11.5px] text-muted">{index === "new" ? "New record" : `Record ${pos + 1} of ${records.length}`}</span>
          <button type="button" className="h-8 border border-ink px-2.5" aria-label="Next record" disabled={index === "new" ? true : pos >= records.length - 1} onClick={() => { if (index !== "new" && pos < records.length - 1) setIndex(records[pos + 1]); }}><ChevronIcon dir="right" size={12} /></button>
        </div>
        <button type="button" className="h-8 border border-ink px-2.5 text-[12.5px]" onClick={() => setIndex("new")}>＋ New</button>
      </div>
      <form
        className="record-form"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        {headers.map((h, i) => (
          <label key={i}>
            <span>{h || col(i)}</span>
            <input aria-label={h || col(i)} value={form[col(i)] ?? ""} onChange={(e) => { setSaved(""); setForm({ ...form, [col(i)]: e.target.value }); }} placeholder={h || col(i)} />
          </label>
        ))}
        <button type="submit" className="solid h-11 w-full text-[14px]">{index === "new" ? "Add record" : "Save changes"}</button>
        {saved && <p role="status" className="font-mono text-[11.5px] text-muted">{saved}</p>}
      </form>
    </div>
  );
}

type FitState = { sheet: number; lastCol: number; widths: number[]; target: number };
function restoreFit(book: Model, f: FitState) {
  for (let c = 1; c <= f.lastCol; c++) {
    try {
      book.setColumnsWidth(f.sheet, c, c, f.widths[c - 1]);
    } catch {
      /* ignore */
    }
  }
}
function applyFit(book: Model, f: FitState) {
  for (let c = 1; c <= f.lastCol; c++) {
    try {
      book.setColumnsWidth(f.sheet, c, c, f.target);
    } catch {
      /* ignore */
    }
  }
}

export default function Sheets({
  data,
  change,
  register,
}: {
  data: WorkbookData & { name: string };
  change: (bytes: string) => void;
  register?: (api: SheetsApi | null) => void;
}) {
  const phone = usePhone();
  const [model, setModel] = useState<Model>();
  const [modelKey] = useState(0);
  const [redraw, setRedraw] = useState(0);
  const [error, fail] = useState("");
  const [notice, setNotice] = useState("");
  const [, setTick] = useState(0);
  const [recordVersion, setRecordVersion] = useState(0);
  const [menu, setMenu] = useState<string | null>(null);
  const [popover, setPopover] = useState<"textColor" | "fillColor" | "borders" | "merge" | "numFmt" | "hAlign" | "vAlign" | "functions" | null>(null);
  const [borderStyle, setBorderStyle] = useState<BorderStyle>(BorderStyle.Thin);
  const [borderColor, setBorderColor] = useState("#202124");
  const [sortHasHeader, setSortHasHeader] = useState(true);
  const [painterStyle, setPainterStyle] = useState<CellStyle | null>(null);
  const [viz, setViz] = useState<{ sel: Selection; suggested: boolean } | null>(null);
  const [mobileView, setMobileView] = useState<"grid" | "records" | "form">("grid");
  const [fit, setFit] = useState(false);
  const [formatOpen, setFormatOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findExpanded, setFindExpanded] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findReplace, setFindReplace] = useState("");
  const [findOpts, setFindOpts] = useState<FindOptions>(DEFAULT_FIND_OPTIONS);
  const [findMatches, setFindMatches] = useState<FindMatch[]>([]);
  const [findIndex, setFindIndex] = useState(0);
  const findInputRef = useRef<HTMLInputElement>(null);
  const fitRef = useRef<FitState | null>(null);
  const [assist, setAssist] = useState<ReturnType<typeof formulaHelp>>(null);
  const [renaming, setRenaming] = useState<{ index: number; value: string } | null>(null);
  const lastCellRef = useRef<string>("");
  const noticeTimer = useRef(0);
  const initial = useRef(data);
  const save = useRef(change);
  save.current = change;
  const stage = useRef<HTMLDivElement>(null);
  useSheetMotion(stage, Boolean(model));
  const importInput = useRef<HTMLInputElement>(null);
  const modelRef = useRef<Model | undefined>(undefined);
  modelRef.current = model;
  const painterRef = useRef<CellStyle | null>(null);
  painterRef.current = painterStyle;

  const repaint = useCallback(() => {
    setRedraw((r) => r + 1);
    setTick((t) => t + 1);
  }, []);

  const focusSheet = useCallback(() => {
    queueMicrotask(() => {
      stage.current?.querySelector<HTMLElement>(".ic-workbook-container")?.focus({ preventScroll: true });
    });
  }, []);

  const flash = useCallback((text: string, target?: Element | null) => {
    setNotice(text);
    const kind = /^Sorted/.test(text) ? "sort" : /^Values pasted/.test(text) ? "paste" : /^Inserted/.test(text) ? "insert" : "save";
    if (target) motionElement(target, kind);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(""), 2000);
    if (target) requestAnimationFrame(() => burstOn(document.querySelector(".sheet-toast"), { count: 12, distance: 30, size: 3 }));
  }, []);
  useEffect(() => () => clearTimeout(noticeTimer.current), []);

  const encodeStable = useCallback(() => {
    const book = modelRef.current;
    if (!book) return "";
    const f = fitRef.current;
    if (!f) return encode(book);
    restoreFit(book, f);
    try {
      return encode(book);
    } finally {
      applyFit(book, f);
    }
  }, []);

  const commit = useCallback(() => {
    const book = modelRef.current;
    if (!book) return;
    try {
      book.flushSendQueue();
      save.current(encodeStable());
      fail("");
    } catch {
      fail("Could not save the spreadsheet. Keep this tab open and export a copy.");
    }
  }, [encodeStable]);

  useEffect(() => {
    let closed = false;
    let book: Model | undefined;
    let dirty = false;
    function sync() {
      if (!book || closed) return;
      try {
        if (book.flushSendQueue().length > 1) dirty = true;
        if (dirty) {
          save.current(encodeStable());
          dirty = false;
          fail("");
        }
      } catch {
        fail("Could not save the spreadsheet. Keep this tab open and export a copy.");
      }
    }
    const afterEdit = () => queueMicrotask(sync);
    const events = ["keydown", "pointerdown", "beforeunload", "visibilitychange"];
    events.forEach((name) => window.addEventListener(name, sync, true));
    const edits = ["keyup", "click", "paste", "cut", "pointerup", "focusout"];
    edits.forEach((name) => window.addEventListener(name, afterEdit, true));
    const timer = window.setInterval(sync, 400);
    void initialize()
      .then(() => init())
      .then(() => {
        if (closed) return;
        book = openWorkbook(initial.current);
        book.flushSendQueue();
        setModel(book);
      })
      .catch(() => fail("Could not open this workbook. The saved file is unchanged."));
    return () => {
      closed = true;
      clearInterval(timer);
      events.forEach((name) => window.removeEventListener(name, sync, true));
      edits.forEach((name) => window.removeEventListener(name, afterEdit, true));
      if (modelRef.current === book) modelRef.current = undefined;
      book?.free();
    };
  }, [encodeStable]);

  // Selection summary & active-cell switch detection (clears formula assist when moving cells).
  useEffect(() => {
    if (!model) return;
    const beat = () => {
      queueMicrotask(() => {
        try {
          const v = model.getSelectedView();
          const key = `${v.sheet}:${v.row}:${v.column}`;
          if (lastCellRef.current && lastCellRef.current !== key) {
            setAssist(null);
          }
          lastCellRef.current = key;
        } catch {
          /* ignore */
        }
        setTick((t) => t + 1);
      });
    };
    const names = ["pointerup", "keyup", "click", "focusout", "paste"];
    names.forEach((n) => window.addEventListener(n, beat, true));
    const timer = window.setInterval(beat, 500);
    return () => {
      names.forEach((n) => window.removeEventListener(n, beat, true));
      clearInterval(timer);
    };
  }, [model]);

  // Close menus, popovers & Find bar on outside click or Escape, returning focus to the sheet.
  useEffect(() => {
    if (!menu && !popover && !findOpen) return;
    const off = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (!target?.closest(".sheet-menu-wrap")) setMenu(null);
      if (!target?.closest(".sheet-pop-wrap")) setPopover(null);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setMenu(null);
        setPopover(null);
        if (findOpen) setFindOpen(false);
        focusSheet();
      }
    };
    addEventListener("pointerdown", off, true);
    addEventListener("keydown", esc);
    return () => {
      removeEventListener("pointerdown", off, true);
      removeEventListener("keydown", esc);
    };
  }, [menu, popover, findOpen, focusSheet]);

  // Formula assistant: watch what is typed in the formula bar, clear on Enter/Tab/Escape/blur.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const onInput = (e: Event) => {
      const t = e.target as HTMLElement | null;
      if (!t || !t.closest(".ic-formula-bar-formula-container")) return;
      const value = (t as HTMLInputElement).value ?? t.textContent ?? "";
      setAssist(formulaHelp(value));
    };
    const onFocusOut = (e: FocusEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest(".ic-formula-bar-formula-container")) {
        setAssist(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Enter" || e.key === "Tab") {
        setAssist(null);
      }
    };
    el.addEventListener("input", onInput, true);
    el.addEventListener("focusout", onFocusOut, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      el.removeEventListener("input", onInput, true);
      el.removeEventListener("focusout", onFocusOut, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [model]);

  // Format Painter: apply copied style to the next clicked/selected cell or range.
  useEffect(() => {
    if (!painterStyle || !model) return;
    const el = stage.current;
    if (!el) return;
    const onPointerUp = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest(".sheet-canvas")) return;
      if (target.closest(".ic-formula-bar-root, .ic-sheet-tab-bar-container")) return;
      queueMicrotask(() => {
        const book = modelRef.current;
        const st = painterRef.current;
        if (!book || !st) return;
        try {
          book.onPasteStyles([[st]]);
          setPainterStyle(null);
          repaint();
          commit();
          flash("Formatting applied");
        } catch {
          setPainterStyle(null);
        }
      });
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPainterStyle(null);
        flash("Format painter cancelled");
      }
    };
    el.addEventListener("pointerup", onPointerUp, true);
    window.addEventListener("keydown", onEsc);
    return () => {
      el.removeEventListener("pointerup", onPointerUp, true);
      window.removeEventListener("keydown", onEsc);
    };
  }, [painterStyle, model, repaint, commit, flash]);

  // Navigate active view to a Find match.
  const goToMatch = useCallback(
    (match: FindMatch | undefined) => {
      const book = modelRef.current;
      if (!book || !match) return;
      try {
        if (book.getSelectedSheet() !== match.sheet) {
          book.setSelectedSheet(match.sheet);
        }
        book.setSelectedCell(match.row, match.column);
        book.setTopLeftVisibleCell(Math.max(1, match.row - 4), Math.max(1, match.column - 2));
        repaint();
      } catch {
        /* ignore */
      }
    },
    [repaint],
  );

  // Re-run Find whenever query or options change while open.
  useEffect(() => {
    if (!findOpen || !modelRef.current) return;
    if (!findQuery) {
      setFindMatches([]);
      setFindIndex(0);
      return;
    }
    const hits = findInWorkbook(modelRef.current, findQuery, findOpts);
    setFindMatches(hits);
    setFindIndex(0);
    if (hits.length > 0) goToMatch(hits[0]);
  }, [findOpen, findQuery, findOpts, goToMatch]);

  const openFind = useCallback((replaceMode: boolean) => {
    setFindOpen(true);
    setFindExpanded(replaceMode);
    setMenu(null);
    setPopover(null);
    queueMicrotask(() => {
      findInputRef.current?.focus();
      findInputRef.current?.select();
    });
  }, []);

  const closeFind = useCallback(() => {
    setFindOpen(false);
    focusSheet();
  }, [focusSheet]);

  const insertTodayDate = useCallback(() => {
    const book = modelRef.current;
    if (!book) return;
    try {
      const v = book.getSelectedView();
      const iso = todayIso();
      book.setUserInput(v.sheet, v.row, v.column, iso);
      book.evaluate();
      repaint();
      commit();
      flash(`Inserted ${iso}`);
    } catch {
      fail("Could not insert today's date.");
    }
  }, [repaint, commit, flash]);

  const pasteValuesOnly = useCallback(async () => {
    const book = modelRef.current;
    if (!book) return;
    try {
      const text = await navigator.clipboard.readText();
      if (!text) return;
      const rows = parseCSV(text, text.includes("\t") ? "\t" : ",");
      const v = book.getSelectedView();
      book.pauseEvaluation();
      try {
        rows.forEach((row, r) => {
          row.forEach((val, c) => {
            if (val === "") book.rangeClearContents(v.sheet, v.row + r, v.column + c, v.row + r, v.column + c);
            else book.setUserInput(v.sheet, v.row + r, v.column + c, val);
          });
        });
      } finally {
        book.resumeEvaluation();
      }
      book.evaluate();
      repaint();
      commit();
      sheetSelectionMotion(stage.current, "paste");
      flash("Values pasted");
    } catch {
      fail("Could not read clipboard text. Allow clipboard access or use Ctrl/Cmd+Shift+V.");
    }
  }, [repaint, commit, flash]);

  const handleSelectAll = useCallback(() => {
    const book = modelRef.current;
    if (!book) return;
    const v = book.getSelectedView();
    const [r1, c1, r2, c2] = v.range;
    const top = Math.min(r1, r2),
      left = Math.min(c1, c2),
      bottom = Math.max(r1, r2),
      right = Math.max(c1, c2);
    const region = dataRegionBounds(book, v.sheet, v.row, v.column);
    if (region) {
      const matchesRegion = top === region.top && left === region.left && bottom === region.bottom && right === region.right;
      if (!matchesRegion) {
        book.setSelectedCell(region.top, region.left);
        book.setSelectedRange(region.top, region.left, region.bottom, region.right);
        repaint();
        return;
      }
      const { maxRow, maxCol } = populatedCells(book, v.sheet);
      if (maxRow > 0 && maxCol > 0 && !(top === 1 && left === 1 && bottom === maxRow && right === maxCol)) {
        book.setSelectedCell(1, 1);
        book.setSelectedRange(1, 1, maxRow, maxCol);
        repaint();
        return;
      }
    }
    book.setSelectedCell(1, 1);
    book.setSelectedRange(1, 1, 1048576, 16384);
    repaint();
  }, [repaint]);

  // Keyboard shortcuts: Ctrl/Cmd+F, Ctrl/Cmd+H, Ctrl/Cmd+A, Ctrl/Cmd+Shift+V, Ctrl/Cmd+;.
  useEffect(() => {
    if (!model) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable ||
          !!target.closest(".ic-cell-editor, .ic-formula-bar-formula-container, .sheet-find"));
      const k = e.key.toLowerCase();
      if (k === "f" && !e.shiftKey) {
        e.preventDefault();
        openFind(false);
      } else if (k === "h" && !e.shiftKey) {
        e.preventDefault();
        openFind(true);
      } else if ((e.key === ";" || e.code === "Semicolon") && !e.shiftKey && !e.altKey && !inEditable && mobileView === "grid") {
        e.preventDefault();
        insertTodayDate();
      } else if (k === "v" && e.shiftKey && !inEditable) {
        e.preventDefault();
        void pasteValuesOnly();
      } else if (k === "a" && !e.shiftKey && !inEditable && mobileView === "grid") {
        e.preventDefault();
        handleSelectAll();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [model, openFind, insertTodayDate, pasteValuesOnly, handleSelectAll, mobileView]);

  const exportFile = useCallback(
    (format: ExportFormat) => {
      const book = modelRef.current;
      if (!book) return;
      if (format === "png" || format === "selection-csv") return void downloadSelection(book, format, fail);
      try {
        if (format === "xlsx") {
          const f = fitRef.current;
          if (f) restoreFit(book, f);
          let bytes: Uint8Array;
          try {
            bytes = book.toXlsx();
          } finally {
            if (f) applyFit(book, f);
          }
          download(data.name + ".xlsx", new Blob([new Uint8Array(bytes)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
        } else {
          const sheet = book.getSelectedSheet();
          download(book.getWorksheetsProperties()[sheet].name + ".csv", new Blob([csv(sheetValues(book, sheet))], { type: "text/csv" }));
        }
        flash(format === "xlsx" ? "XLSX downloaded" : "CSV downloaded");
      } catch {
        fail("Could not export this workbook. Try a smaller range or another format.");
      }
    },
    [data.name, flash],
  );

  const doView = useCallback(
    (action: "ascending" | "descending" | "matching") => {
      const book = modelRef.current;
      if (!book) return;
      try {
        addView(book, action);
        repaint();
        fail("");
        flash("Linked sheet created");
        commit();
      } catch (err) {
        fail(err instanceof Error ? err.message : "Could not create the linked sheet.");
      }
    },
    [commit, flash, repaint],
  );

  const doSortInPlace = useCallback(
    (ascending: boolean) => {
      const book = modelRef.current;
      if (!book) return;
      const v = book.getSelectedView();
      const [r1, c1, r2, c2] = v.range;
      let top = Math.min(r1, r2),
        bottom = Math.max(r1, r2),
        left = Math.min(c1, c2),
        right = Math.max(c1, c2);
      if (top === bottom) {
        const region = dataRegionBounds(book, v.sheet, v.row, v.column);
        if (!region || region.top === region.bottom) {
          fail("Select a range with at least two rows to sort.");
          return;
        }
        ({ top, bottom, left, right } = region);
      }
      try {
        const sourceRows = r1 !== r2 && bottom - top < 24 && document.documentElement.dataset.motion === "full" ? [] as number[] : undefined;
        const ok = sortRangeInPlace(book, v.sheet, top, left, bottom, right, v.column, ascending, sortHasHeader, sourceRows);
        if (!ok) {
          fail("Need at least two data rows to sort.");
          return;
        }
        // The canvas still displays the previous order until repaint.
        const moved = sourceRows && animateSortedRows(stage.current, sourceRows, sortHasHeader,
          index => book.getRowHeight(v.sheet, top + index));
        repaint();
        commit();
        if (!moved) sheetSelectionMotion(stage.current, "sort");
        flash(ascending ? "Sorted A → Z" : "Sorted Z → A");
      } catch {
        fail("Could not sort this range.");
      }
    },
    [sortHasHeader, repaint, commit, flash],
  );

  const openVisualize = useCallback(() => {
    const book = modelRef.current;
    if (!book) return;
    let sel = readSelection(book);
    if (!sel) return;
    let suggested = false;
    if (sel.single) {
      const block = populatedBlock(book, sel.sheet, sel.top, sel.left);
      if (block && (block.right > block.left || block.bottom > block.top)) {
        const whole = selectionFromRange(book, sel.sheet, block.top, block.left, block.bottom, block.right);
        if (whole) {
          sel = whole;
          suggested = true;
        }
      }
    }
    setViz({ sel, suggested });

  }, []);

  const addSheet = useCallback(() => {
    const book = modelRef.current;
    if (!book) return;
    const names = book.getWorksheetsProperties().map((s) => s.name);
    book.newSheet();
    const idx = names.length;
    let name = `Sheet ${idx + 1}`;
    let n = 2;
    while (names.includes(name)) name = `Sheet ${idx + 1} (${n++})`;
    book.renameSheet(idx, name);
    book.setSelectedSheet(idx);
    repaint();
    commit();
  }, [commit, repaint]);

  useEffect(() => {
    if (!register) return;
    register({ exportFile, addView: doView, openVisualize, newSheet: addSheet });
    return () => register(null);
  }, [register, exportFile, doView, openVisualize, addSheet]);

  if (!model) return <p role="status" className="p-4">{error || "Opening spreadsheet…"}</p>;

  const sel = readSelection(model);
  const st = styleOf(model);
  const font = st?.style.font;
  const fill = st?.style.fill;
  const alignment = st?.style.alignment;
  const numFmt = st?.style.num_fmt ?? "general";
  const fontColorHex = resolveColorSafe(model, font?.color);
  const fillColorHex = resolveFillColor(model, fill);
  const activeHAlign: "left" | "center" | "right" =
    alignment?.horizontal === "center" ? "center" : alignment?.horizontal === "right" ? "right" : "left";
  const activeVAlign: "top" | "middle" | "bottom" =
    alignment?.vertical === "top" ? "top" : alignment?.vertical === "center" ? "middle" : "bottom";
  const sheetIndex = model.getSelectedSheet();
  const sheetNames = model.getWorksheetsProperties().map((s) => s.name);
  const similar = similarSheetGroups(sheetNames);
  const gridLines = model.getShowGridLines(sheetIndex);
  const frozenRows = model.getFrozenRowsCount(sheetIndex);
  const frozenCols = model.getFrozenColumnsCount(sheetIndex);
  const canUndo = model.canUndo();
  const canRedo = model.canRedo();
  const selCols = sel ? sel.right - sel.left + 1 : 1;
  const selRows = sel ? sel.bottom - sel.top + 1 : 1;
  const summary = sel ? selectionSummary(sel.cells, selRows * selCols) : null;
  const stats = summary === "too-large" ? null : summary;
  const selectionHint = summary === "too-large" ? "Selection too large to summarize" : "";
  const fmtNum = (n: number) => (Math.abs(n) >= 1000 ? n.toLocaleString("en-US", { maximumFractionDigits: 2 }) : String(Math.round(n * 100) / 100));

  const applyStyle = (path: string, value: string) => {
    try {
      model.updateRangeStyle(area(model), path, value);
      repaint();
      commit();
    } catch {
      fail("That formatting could not be applied to this selection.");
    }
    setMenu(null);
  };

  const applyBorder = (type: BorderType) => {
    try {
      model.setAreaWithBorder(area(model), {
        type,
        item: {
          style: borderStyle,
          color: type === BorderType.None ? undefined : borderColor,
        },
      });
      repaint();
      commit();
    } catch {
      fail("Could not apply borders to this selection.");
    }
    setPopover(null);
  };

  const insertQuickFunction = (fn: (typeof QUICK_FUNCTIONS)[number]["name"], aggregate: boolean) => {
    const book = modelRef.current;
    if (!book) return;
    setPopover(null);
    const v = book.getSelectedView();
    const [r1, c1, r2, c2] = v.range;
    const top = Math.min(r1, r2),
      bottom = Math.max(r1, r2),
      left = Math.min(c1, c2),
      right = Math.max(c1, c2);
    const multi = bottom > top || right > left;
    const rangeRef = `${col(left - 1)}${top}:${col(right - 1)}${bottom}`;
    const isEmpty = (r: number, c: number) => {
      try {
        return book.getCellContent(v.sheet, r, c) === "";
      } catch {
        return false;
      }
    };
    const isInside = (r: number, c: number) => r >= top && r <= bottom && c >= left && c <= right;

    let targetRow = v.row;
    let targetCol = v.column;
    let formula = `=${fn}()`;

    if (multi && aggregate) {
      const isHorizontal = top === bottom && right > left;
      if (isHorizontal) {
        if (right + 1 <= 16384 && isEmpty(top, right + 1)) {
          targetRow = top;
          targetCol = right + 1;
          formula = `=${fn}(${rangeRef})`;
        } else if (!isInside(v.row, v.column)) {
          formula = `=${fn}(${rangeRef})`;
        }
      } else {
        if (bottom + 1 <= 1048576 && isEmpty(bottom + 1, left)) {
          targetRow = bottom + 1;
          targetCol = left;
          formula = `=${fn}(${rangeRef})`;
        } else if (!isInside(v.row, v.column)) {
          formula = `=${fn}(${rangeRef})`;
        }
      }
    }

    try {
      book.setUserInput(v.sheet, targetRow, targetCol, formula);
      book.evaluate();
      if (targetRow !== v.row || targetCol !== v.column) {
        book.setSelectedCell(targetRow, targetCol);
      }
      repaint();
      commit();
      setAssist(formula.endsWith("()") ? formulaHelp(`=${fn}(`) : null);
      flash(`Inserted ${formula} at ${col(targetCol - 1)}${targetRow}`);
      focusSheet();
    } catch {
      fail(`Could not insert =${fn}().`);
    }
  };

  const applyMerge = (kind: "all" | "across" | "down" | "unmerge") => {
    try {
      const a = area(model);
      if (kind === "all") model.mergeCells(a);
      else if (kind === "across") model.mergeCellsAcross(a);
      else if (kind === "down") model.mergeCellsDown(a);
      else model.unmergeCells(a);
      repaint();
      commit();
    } catch (e) {
      fail(e instanceof Error ? e.message : "Could not merge these cells.");
    }
    setPopover(null);
    setMenu(null);
  };

  const doUndo = () => {
    if (!model.canUndo()) return;
    try {
      model.undo();
      repaint();
      commit();
    } catch {
      /* ignore */
    }
    setMenu(null);
  };

  const doRedo = () => {
    if (!model.canRedo()) return;
    try {
      model.redo();
      repaint();
      commit();
    } catch {
      /* ignore */
    }
    setMenu(null);
  };

  const clearFormatting = () => {
    try {
      const a = area(model);
      model.rangeClearFormatting(a.sheet, a.row, a.column, a.row + a.height - 1, a.column + a.width - 1);
      repaint();
      commit();
      flash("Formatting cleared");
    } catch {
      /* ignore */
    }
    setMenu(null);
  };

  const clearContents = () => {
    try {
      const a = area(model);
      model.rangeClearContents(a.sheet, a.row, a.column, a.row + a.height - 1, a.column + a.width - 1);
      repaint();
      commit();
    } catch {
      /* ignore */
    }
    setMenu(null);
  };

  const importTable = async (file: File) => {
    try {
      const isXlsx = /\.xlsx$/i.test(file.name);
      const isCsvTsv = /\.(csv|tsv)$/i.test(file.name);
      if (!isXlsx && !isCsvTsv) throw Error("Choose a CSV, TSV, or XLSX file.");
      if (file.size > (isXlsx ? 10 : 2) * 1024 * 1024) throw Error(`Choose a file under ${isXlsx ? 10 : 2} MB.`);
      const book = modelRef.current;
      if (!book) return;

      if (isXlsx) {
        const imported = Model.fromXlsx(new Uint8Array(await file.arrayBuffer()), "Imported", "en", "UTC", "en");
        try {
          const srcSheets = imported.getWorksheetsProperties();
          let firstAdded = -1;
          book.pauseEvaluation();
          try {
            srcSheets.forEach((src, sIdx) => {
              const existing = book.getWorksheetsProperties().map((s) => s.name.toLowerCase());
              const base = src.name.replace(/[\\/\[\]:*?]/g, " ").trim().slice(0, 27) || "Imported";
              let name = base,
                suffix = 2;
              while (existing.includes(name.toLowerCase())) name = `${base.slice(0, 26)} (${suffix++})`;
              const destIdx = existing.length;
              if (firstAdded < 0) firstAdded = destIdx;
              book.newSheet();
              book.renameSheet(destIdx, name);
              const { entries } = populatedCells(imported, sIdx);
              for (const [r, c] of entries) {
                const content = imported.getCellContent(sIdx, r, c);
                if (content !== "") book.setUserInput(destIdx, r, c, content);
              }
            });
          } finally {
            book.resumeEvaluation();
          }
          book.evaluate();
          if (firstAdded >= 0) book.setSelectedSheet(firstAdded);
          repaint();
          commit();
          flash(`Imported ${srcSheets.length} ${srcSheets.length === 1 ? "sheet" : "sheets"} from ${file.name}`);
        } finally {
          imported.free();
        }
        return;
      }

      const rows = parseCSV(await file.text(), /\.tsv$/i.test(file.name) ? "\t" : ",");
      if (rows.reduce((n, row) => n + row.length, 0) > 100000 || rows.some((row) => row.length > 16384) || rows.length > 1048576)
        throw Error("This table is too large to import here.");
      const names = book.getWorksheetsProperties().map((s) => s.name.toLowerCase());
      const base = file.name.replace(/\.(csv|tsv)$/i, "").replace(/[\\/\[\]:*?]/g, " ").trim().slice(0, 27) || "Imported";
      let name = base,
        suffix = 2;
      while (names.includes(name.toLowerCase())) name = base + " (" + suffix++ + ")";
      const index = names.length;
      const previous = book.getSelectedSheet();
      book.newSheet();
      try {
        book.renameSheet(index, name);
        book.pauseEvaluation();
        try {
          rows.forEach((row, r) =>
            row.forEach((value, c) => {
              if (value !== "") {
                const literal = /^(?:0\d+|\d{16,})$/.test(value);
                book.setUserInput(index, r + 1, c + 1, literal ? "'" + value : value);
              }
            }),
          );
        } finally {
          book.resumeEvaluation();
        }
        book.evaluate();
        book.setSelectedSheet(index);
      } catch (err) {
        book.deleteSheet(index);
        book.setSelectedSheet(previous);
        throw err;
      }
      repaint();
      commit();
      flash("Table imported into " + name);
    } catch (err) {
      fail(err instanceof Error ? err.message : "Could not import the table.");
    }
  };

  const toggleFit = () => {
    const book = modelRef.current;
    if (!book) return;
    if (fitRef.current) {
      restoreFit(book, fitRef.current);
      fitRef.current = null;
      setFit(false);
      repaint();
      flash("Original column widths restored");
      setMenu(null);
      return;
    }
    const { maxCol } = populatedCells(book, sheetIndex, { maxRows: 400 });
    const lastCol = Math.min(16, Math.max(1, maxCol || 1));
    const width = stage.current?.querySelector<HTMLElement>(".sheet-canvas")?.clientWidth ?? window.innerWidth;
    const target = Math.floor((width - 54) / lastCol);
    if (phone && target < 72) {
      flash("Too many columns to fit readably — opened Records view");
      setMobileView("records");
      setFit(false);
      setMenu(null);
      return;
    }
    const widths = Array.from({ length: lastCol }, (_, i) => {
      try {
        return book.getColumnWidth(sheetIndex, i + 1);
      } catch {
        return 100;
      }
    });
    const state = { sheet: sheetIndex, lastCol, widths, target: Math.max(56, Math.min(180, target)) };
    fitRef.current = state;
    applyFit(book, state);
    setFit(true);
    flash(`Fitted ${lastCol} ${lastCol === 1 ? "column" : "columns"} to the screen`);
    repaint();
    setMenu(null);
  };

  const renameSheet = () => {
    if (!renaming) return;
    const name = renaming.value.trim();
    if (!name) return;
    try {
      model.renameSheet(renaming.index, name);
      setRenaming(null);
      repaint();
      commit();
    } catch (e) {
      fail(e instanceof Error ? e.message : "That sheet name can't be used.");
    }
  };

  const setFreezeRows = (count: number) => {
    try {
      model.setFrozenRowsCount(sheetIndex, count);
      repaint();
      commit();
    } catch {
      /* ignore */
    }
    setMenu(null);
  };

  const setFreezeCols = (count: number) => {
    try {
      model.setFrozenColumnsCount(sheetIndex, count);
      repaint();
      commit();
    } catch {
      /* ignore */
    }
    setMenu(null);
  };

  const toggleFormatPainter = () => {
    if (painterStyle) {
      setPainterStyle(null);
      return;
    }
    if (st?.style) {
      setPainterStyle(st.style);
      setPopover(null);
      setMenu(null);
      flash("Format painter active — click or drag a range");
    }
  };

  const findNext = (dir: 1 | -1) => {
    if (!findMatches.length) return;
    const next = (findIndex + dir + findMatches.length) % findMatches.length;
    setFindIndex(next);
    goToMatch(findMatches[next]);
  };

  const doReplaceCurrent = () => {
    const match = findMatches[findIndex];
    if (!match) return;
    if (replaceMatch(model, match, findQuery, findReplace, findOpts)) {
      const updated = findInWorkbook(model, findQuery, findOpts);
      setFindMatches(updated);
      const nextIdx = updated.length ? Math.min(findIndex, updated.length - 1) : 0;
      setFindIndex(nextIdx);
      if (updated[nextIdx]) goToMatch(updated[nextIdx]);
      else repaint();
      commit();
      flash("Replaced 1 match");
    }
  };

  const doReplaceAll = () => {
    const count = replaceAllMatches(model, findMatches, findQuery, findReplace, findOpts);
    if (count > 0) {
      const updated = findInWorkbook(model, findQuery, findOpts);
      setFindMatches(updated);
      setFindIndex(0);
      repaint();
      commit();
      flash(`Replaced ${count} ${count === 1 ? "match" : "matches"}`);
    }
  };

  const currentFontSize = Math.round(font?.sz ?? 11);
  const bumpFontSize = (delta: number) => {
    const next = Math.max(6, Math.min(96, currentFontSize + delta));
    applyStyle("font.size", String(next));
  };

  const menuBtn = (id: string, label: string) => (
    <div className="sheet-menu-wrap">
      <button
        type="button"
        className="sheet-menu-btn"
        aria-haspopup="menu"
        aria-expanded={menu === id}
        onClick={() => {
          setFormatOpen(false);
          setPopover(null);
          setMenu((m) => (m === id ? null : id));
        }}
      >
        {label}
      </button>
      {menu === id && menus(id)}
    </div>
  );

  const menus = (id: string) =>
    id === "file" ? (
      <div className="doc-menu sheet-menu" role="menu" aria-label="File">
        <button type="button" role="menuitem" onClick={() => { setMenu(null); importInput.current?.click(); }}>Import CSV, TSV, or XLSX as new sheet…</button>
        <button type="button" role="menuitem" onClick={() => { save.current(encodeStable()); flash("Saved"); setMenu(null); }}>Save now</button>
        <div className="doc-menu-sep" />
        <div className="doc-menu-label">Download</div>
        <button type="button" role="menuitem" onClick={() => { exportFile("xlsx"); setMenu(null); }}>Excel (.xlsx)</button>
        <button type="button" role="menuitem" onClick={() => { exportFile("csv"); setMenu(null); }}>CSV (.csv)</button>
        <button type="button" role="menuitem" onClick={() => { exportFile("selection-csv"); setMenu(null); }}>Selection (.csv)</button>
        <button type="button" role="menuitem" onClick={() => { exportFile("png"); setMenu(null); }}>Selection (.png)</button>
        <div className="doc-menu-sep" />
        <button type="button" role="menuitem" onClick={() => { setMenu(null); window.print(); }}>Print / Export PDF</button>
      </div>
    ) : id === "edit" ? (
      <div className="doc-menu sheet-menu" role="menu" aria-label="Edit">
        <button type="button" role="menuitem" disabled={!canUndo} onClick={doUndo}>
          <span className="sheet-menu-row"><span>Undo</span><span className="sheet-menu-kbd">{MOD_KEY}Z</span></span>
        </button>
        <button type="button" role="menuitem" disabled={!canRedo} onClick={doRedo}>
          <span className="sheet-menu-row"><span>Redo</span><span className="sheet-menu-kbd">{MOD_KEY}Y</span></span>
        </button>
        <div className="doc-menu-sep" />
        <button type="button" role="menuitem" onClick={() => openFind(true)}>
          <span className="sheet-menu-row"><span>Find & Replace…</span><span className="sheet-menu-kbd">{MOD_KEY}H</span></span>
        </button>
        <button type="button" role="menuitem" onClick={() => { setMenu(null); void pasteValuesOnly(); }}>
          <span className="sheet-menu-row"><span>Paste values only</span><span className="sheet-menu-kbd">{SHIFT_MOD_KEY}V</span></span>
        </button>
        <button type="button" role="menuitem" onClick={() => { setMenu(null); insertTodayDate(); }}>
          <span className="sheet-menu-row"><span>Insert today's date</span><span className="sheet-menu-kbd">{MOD_KEY};</span></span>
        </button>
        <div className="doc-menu-sep" />
        <button type="button" role="menuitem" onClick={clearContents}>
          <span className="sheet-menu-row"><span>Clear contents</span><span className="sheet-menu-kbd">Del</span></span>
        </button>
        <button type="button" role="menuitem" onClick={clearFormatting}>Clear formatting</button>
      </div>
    ) : id === "format" ? (
      <div className="doc-menu sheet-menu" role="menu" aria-label="Format">
        <button type="button" role="menuitemcheckbox" aria-checked={!!font?.b} onClick={() => applyStyle("font.b", String(!font?.b))}><b>B</b> Bold</button>
        <button type="button" role="menuitemcheckbox" aria-checked={!!font?.i} onClick={() => applyStyle("font.i", String(!font?.i))}><i>I</i> Italic</button>
        <button type="button" role="menuitemcheckbox" aria-checked={!!font?.u} onClick={() => applyStyle("font.u", String(!font?.u))}><u>U</u> Underline</button>
        <button type="button" role="menuitemcheckbox" aria-checked={!!font?.strike} onClick={() => applyStyle("font.strike", String(!font?.strike))}><s>S</s> Strikethrough</button>
        <div className="doc-menu-sep" />
        <button type="button" role="menuitemcheckbox" aria-checked={!!alignment?.wrap_text} onClick={() => applyStyle("alignment.wrap_text", String(!alignment?.wrap_text))}>Wrap text</button>
        <div className="doc-menu-sep" />
        <div className="doc-menu-label">Number format</div>
        {NUMBER_FORMATS.slice(0, 6).map((nf) => (
          <button key={nf.id} type="button" role="menuitemradio" aria-checked={numFmt === nf.fmt} onClick={() => applyStyle("num_fmt", nf.fmt)}>
            <span className="sheet-menu-row"><span>{nf.label}</span><span className="sheet-menu-kbd">{nf.sample}</span></span>
          </button>
        ))}
        <div className="doc-menu-sep" />
        <div className="doc-menu-label">Alignment</div>
        <button type="button" role="menuitemradio" aria-checked={alignment?.horizontal === "left"} onClick={() => applyStyle("alignment.horizontal", "left")}>Align left</button>
        <button type="button" role="menuitemradio" aria-checked={alignment?.horizontal === "center"} onClick={() => applyStyle("alignment.horizontal", "center")}>Align center</button>
        <button type="button" role="menuitemradio" aria-checked={alignment?.horizontal === "right"} onClick={() => applyStyle("alignment.horizontal", "right")}>Align right</button>
        <div className="doc-menu-sep" />
        <button type="button" role="menuitem" onClick={() => applyMerge("all")}>Merge all</button>
        <button type="button" role="menuitem" onClick={() => applyMerge("unmerge")}>Unmerge</button>
        <div className="doc-menu-sep" />
        <button type="button" role="menuitem" onClick={clearFormatting}>Clear formatting</button>
      </div>
    ) : id === "insert" ? (
      <div className="doc-menu sheet-menu" role="menu" aria-label="Insert">
        <button type="button" role="menuitem" onClick={() => { try { model.insertRows(sheetIndex, sel?.top ?? 1, 1); repaint(); commit(); } catch { /* ignore */ } setMenu(null); }}>Row above</button>
        <button type="button" role="menuitem" onClick={() => { try { model.insertRows(sheetIndex, (sel?.bottom ?? 1) + 1, 1); repaint(); commit(); } catch { /* ignore */ } setMenu(null); }}>Row below</button>
        <button type="button" role="menuitem" onClick={() => { try { model.insertColumns(sheetIndex, sel?.left ?? 1, 1); repaint(); commit(); } catch { /* ignore */ } setMenu(null); }}>Column left</button>
        <button type="button" role="menuitem" onClick={() => { try { model.insertColumns(sheetIndex, (sel?.right ?? 1) + 1, 1); repaint(); commit(); } catch { /* ignore */ } setMenu(null); }}>Column right</button>
        <div className="doc-menu-sep" />
        <button type="button" role="menuitem" onClick={() => { try { model.deleteRows(sheetIndex, sel?.top ?? 1, selRows); repaint(); commit(); } catch { /* ignore */ } setMenu(null); }}>
          Delete {selRows > 1 ? `${selRows} rows` : "row"}
        </button>
        <button type="button" role="menuitem" onClick={() => { try { model.deleteColumns(sheetIndex, sel?.left ?? 1, selCols); repaint(); commit(); } catch { /* ignore */ } setMenu(null); }}>
          Delete {selCols > 1 ? `${selCols} columns` : "column"}
        </button>
        <div className="doc-menu-sep" />
        <button type="button" role="menuitem" onClick={() => { addSheet(); setMenu(null); }}>New sheet</button>
        <button type="button" role="menuitem" onClick={() => { openVisualize(); setMenu(null); }}>Visualize / Chart…</button>
      </div>
    ) : id === "data" ? (
      <div className="doc-menu sheet-menu" role="menu" aria-label="Data">
        <div className="doc-menu-label">Sort range in place (active column)</div>
        <label className="sheet-menu-check">
          <input type="checkbox" checked={sortHasHeader} onChange={(e) => setSortHasHeader(e.target.checked)} />
          Data has header row
        </label>
        <button type="button" role="menuitem" onClick={() => { doSortInPlace(true); setMenu(null); }}>Sort range A → Z</button>
        <button type="button" role="menuitem" onClick={() => { doSortInPlace(false); setMenu(null); }}>Sort range Z → A</button>
        <div className="doc-menu-sep" />
        <div className="doc-menu-label">Create a linked sheet</div>
        <button type="button" role="menuitem" onClick={() => { doView("ascending"); setMenu(null); }}>Sorted view A → Z (new sheet)</button>
        <button type="button" role="menuitem" onClick={() => { doView("descending"); setMenu(null); }}>Sorted view Z → A (new sheet)</button>
        <button type="button" role="menuitem" onClick={() => { doView("matching"); setMenu(null); }}>Filtered view by active cell (new sheet)</button>
        <p className="doc-menu-note">The linked sheet follows edits to the original range.</p>
        <div className="doc-menu-sep" />
        <button type="button" role="menuitem" onClick={() => { openVisualize(); setMenu(null); }}>Visualize selection…</button>
      </div>
    ) : (
      <div className="doc-menu sheet-menu" role="menu" aria-label="View">
        <div className="doc-menu-label">Freeze panes</div>
        <div className="sheet-menu-sub">
          <button type="button" role="menuitemradio" aria-checked={frozenRows === 0 && frozenCols === 0} onClick={() => { model.setFrozenRowsCount(sheetIndex, 0); model.setFrozenColumnsCount(sheetIndex, 0); repaint(); commit(); setMenu(null); }}>No frozen rows / columns</button>
          <button type="button" role="menuitemradio" aria-checked={frozenRows === 1} onClick={() => setFreezeRows(1)}>1 row</button>
          <button type="button" role="menuitemradio" aria-checked={frozenRows === 2} onClick={() => setFreezeRows(2)}>2 rows</button>
          <button type="button" role="menuitem" onClick={() => setFreezeRows(sel?.bottom ?? 1)}>Up to current row ({sel?.bottom ?? 1})</button>
          <button type="button" role="menuitemradio" aria-checked={frozenCols === 1} onClick={() => setFreezeCols(1)}>1 column</button>
          <button type="button" role="menuitem" onClick={() => setFreezeCols(sel?.right ?? 1)}>Up to current column ({col((sel?.right ?? 1) - 1)})</button>
        </div>
        <div className="doc-menu-sep" />
        <button type="button" role="menuitemcheckbox" aria-checked={gridLines} onClick={() => { try { model.setShowGridLines(sheetIndex, !gridLines); repaint(); commit(); } catch { /* ignore */ } setMenu(null); }}>Show gridlines</button>
        <button type="button" role="menuitemcheckbox" aria-checked={fit} onClick={toggleFit}>Fit data to screen</button>
        <div className="doc-menu-sep" />
        <div className="doc-menu-label">Spreadsheet view</div>
        <button type="button" role="menuitemradio" aria-checked={mobileView === "grid"} onClick={() => { setMobileView("grid"); setMenu(null); }}>Grid view</button>
        <button type="button" role="menuitemradio" aria-checked={mobileView === "records"} onClick={() => { setMobileView("records"); setMenu(null); }}>Records (cards)</button>
        <button type="button" role="menuitemradio" aria-checked={mobileView === "form"} onClick={() => { setMobileView("form"); setMenu(null); }}>Form view</button>
      </div>
    );

  const togglePopover = (id: NonNullable<typeof popover>) => {
    setMenu(null);
    setPopover((p) => (p === id ? null : id));
  };

  return (
    <>
      <input
        ref={importInput}
        type="file"
        accept=".csv,.tsv,.xlsx,text/csv,text/tab-separated-values,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        hidden
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (file) void importTable(file);
        }}
      />
      {error && (
        <div role="alert">
          {error}{" "}
          <button type="button" onClick={() => fail("")}>
            Dismiss
          </button>
        </div>
      )}
      {!phone && (
        <div className="editor-menubar sheet-menubar" role="group" aria-label="Spreadsheet menus">
          {menuBtn("file", "File")}
          {menuBtn("edit", "Edit")}
          {menuBtn("view", "View")}
          {menuBtn("insert", "Insert")}
          {menuBtn("format", "Format")}
          {menuBtn("data", "Data")}
        </div>
      )}
      {!phone && mobileView === "grid" && (
        <div className="tools sheet-toolbar" role="toolbar" aria-label="Spreadsheet tools">
          <button type="button" className="sheet-ico" aria-label="Undo" title={`Undo (${MOD_KEY}Z)`} disabled={!canUndo} onClick={doUndo}>
            <EditorGlyph name="undo" />
          </button>
          <button type="button" className="sheet-ico" aria-label="Redo" title={`Redo (${MOD_KEY}Y)`} disabled={!canRedo} onClick={doRedo}>
            <EditorGlyph name="redo" />
          </button>
          <button type="button" className="sheet-tool-btn" aria-label="Print" title="Print / Export PDF" onClick={() => window.print()}>
            ⎙
          </button>
          <button
            type="button"
            className="sheet-tool-btn"
            aria-label="Format painter"
            title="Copy formatting from active cell"
            aria-pressed={!!painterStyle}
            onClick={toggleFormatPainter}
          >
            ◧
          </button>
          <span className="doc-sep" />
          <button type="button" className="sheet-tool-btn sheet-tool-fmt" aria-label="Currency format" title="Format as currency" aria-pressed={numFmt === FMT.currency} onClick={() => applyStyle("num_fmt", FMT.currency)}>
            $
          </button>
          <button type="button" className="sheet-tool-btn sheet-tool-fmt" aria-label="Percent format" title="Format as percent" aria-pressed={numFmt === FMT.percent} onClick={() => applyStyle("num_fmt", FMT.percent)}>
            %
          </button>
          <button type="button" className="sheet-tool-btn sheet-tool-fmt" aria-label="Decrease decimal places" title="Decrease decimal places" onClick={() => applyStyle("num_fmt", stepNumberFormatDecimals(numFmt, -1))}>
            .0
          </button>
          <button type="button" className="sheet-tool-btn sheet-tool-fmt" aria-label="Increase decimal places" title="Increase decimal places" onClick={() => applyStyle("num_fmt", stepNumberFormatDecimals(numFmt, 1))}>
            .00
          </button>
          <div className="sheet-pop-wrap">
            <button type="button" className="sheet-tool-btn sheet-tool-fmt" aria-label="More number formats" title="More number formats" aria-haspopup="true" aria-expanded={popover === "numFmt"} onClick={() => togglePopover("numFmt")}>
              123<ChevronIcon dir="down" size={10} className="sheet-tool-caret" />
            </button>
            {popover === "numFmt" && (
              <div className="sheet-pop sheet-pop-list" role="menu" aria-label="Number formats">
                {NUMBER_FORMATS.map((nf) => (
                  <button
                    key={nf.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={numFmt === nf.fmt}
                    onClick={() => {
                      applyStyle("num_fmt", nf.fmt);
                      setPopover(null);
                    }}
                  >
                    <span>{nf.label}</span>
                    <span className="sheet-pop-hint">{nf.sample}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <span className="doc-sep" />
          <div className="sheet-font-stepper" role="group" aria-label="Font size">
            <button type="button" aria-label="Decrease font size" title="Decrease font size" onClick={() => bumpFontSize(-1)}>
              −
            </button>
            <select aria-label="Cell font size" value={String(currentFontSize)} onChange={(e) => applyStyle("font.size", e.target.value)}>
              {[6, 7, 8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            <button type="button" aria-label="Increase font size" title="Increase font size" onClick={() => bumpFontSize(1)}>
              +
            </button>
          </div>
          <span className="doc-sep" />
          <button type="button" className="sheet-tool-btn" aria-label="Bold" title={`Bold (${MOD_KEY}B)`} aria-pressed={!!font?.b} onClick={() => applyStyle("font.b", String(!font?.b))}>
            <b>B</b>
          </button>
          <button type="button" className="sheet-tool-btn" aria-label="Italic" title={`Italic (${MOD_KEY}I)`} aria-pressed={!!font?.i} onClick={() => applyStyle("font.i", String(!font?.i))}>
            <i>I</i>
          </button>
          <button type="button" className="sheet-tool-btn" aria-label="Underline" title={`Underline (${MOD_KEY}U)`} aria-pressed={!!font?.u} onClick={() => applyStyle("font.u", String(!font?.u))}>
            <u>U</u>
          </button>
          <button type="button" className="sheet-tool-btn" aria-label="Strikethrough" title="Strikethrough" aria-pressed={!!font?.strike} onClick={() => applyStyle("font.strike", String(!font?.strike))}>
            <s>S</s>
          </button>
          <div className="sheet-pop-wrap">
            <button type="button" className="sheet-tool-btn sheet-tool-color-btn" aria-label="Text color" title={fontColorHex ? `Text color (${fontColorHex})` : "Text color"} aria-haspopup="dialog" aria-expanded={popover === "textColor"} onClick={() => togglePopover("textColor")}>
              <b>A</b>
              <span className="sheet-color-bar" style={{ background: fontColorHex || "var(--ink)" }} />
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
              <span style={{ fontSize: 11, lineHeight: 1 }}>Fill</span>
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
              ⊞<ChevronIcon dir="down" size={10} className="sheet-tool-caret" />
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
                    <button key={type} type="button" onClick={() => applyBorder(type)}>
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
              ⊟<ChevronIcon dir="down" size={10} className="sheet-tool-caret" />
            </button>
            {popover === "merge" && (
              <div className="sheet-pop sheet-pop-list" role="menu" aria-label="Merge options">
                <button type="button" role="menuitem" onClick={() => applyMerge("all")}>Merge all</button>
                <button type="button" role="menuitem" onClick={() => applyMerge("across")}>Merge horizontally</button>
                <button type="button" role="menuitem" onClick={() => applyMerge("down")}>Merge vertically</button>
                <button type="button" role="menuitem" onClick={() => applyMerge("unmerge")}>Unmerge</button>
              </div>
            )}
          </div>
          <span className="doc-sep" />
          <div className="sheet-pop-wrap">
            <button type="button" className="sheet-tool-btn" aria-label="Horizontal alignment" title={`Horizontal alignment (${activeHAlign})`} aria-haspopup="menu" aria-expanded={popover === "hAlign"} onClick={() => togglePopover("hAlign")}>
              <AlignGlyph kind={activeHAlign} />
              <ChevronIcon dir="down" size={10} className="sheet-tool-caret" />
            </button>
            {popover === "hAlign" && (
              <div className="sheet-pop sheet-pop-list" role="menu" aria-label="Horizontal alignment">
                <button type="button" role="menuitemradio" aria-checked={alignment?.horizontal === "left"} onClick={() => { applyStyle("alignment.horizontal", "left"); setPopover(null); focusSheet(); }}>
                  <span className="sheet-pop-item"><AlignGlyph kind="left" />Left</span>
                </button>
                <button type="button" role="menuitemradio" aria-checked={alignment?.horizontal === "center"} onClick={() => { applyStyle("alignment.horizontal", "center"); setPopover(null); focusSheet(); }}>
                  <span className="sheet-pop-item"><AlignGlyph kind="center" />Center</span>
                </button>
                <button type="button" role="menuitemradio" aria-checked={alignment?.horizontal === "right"} onClick={() => { applyStyle("alignment.horizontal", "right"); setPopover(null); focusSheet(); }}>
                  <span className="sheet-pop-item"><AlignGlyph kind="right" />Right</span>
                </button>
              </div>
            )}
          </div>
          <div className="sheet-pop-wrap">
            <button type="button" className="sheet-tool-btn" aria-label="Vertical alignment" title={`Vertical alignment (${activeVAlign})`} aria-haspopup="menu" aria-expanded={popover === "vAlign"} onClick={() => togglePopover("vAlign")}>
              <AlignGlyph kind={activeVAlign} />
              <ChevronIcon dir="down" size={10} className="sheet-tool-caret" />
            </button>
            {popover === "vAlign" && (
              <div className="sheet-pop sheet-pop-list" role="menu" aria-label="Vertical alignment">
                <button type="button" role="menuitemradio" aria-checked={alignment?.vertical === "top"} onClick={() => { applyStyle("alignment.vertical", "top"); setPopover(null); focusSheet(); }}>
                  <span className="sheet-pop-item"><AlignGlyph kind="top" />Top</span>
                </button>
                <button type="button" role="menuitemradio" aria-checked={alignment?.vertical === "center"} onClick={() => { applyStyle("alignment.vertical", "center"); setPopover(null); focusSheet(); }}>
                  <span className="sheet-pop-item"><AlignGlyph kind="middle" />Middle</span>
                </button>
                <button type="button" role="menuitemradio" aria-checked={alignment?.vertical === "bottom"} onClick={() => { applyStyle("alignment.vertical", "bottom"); setPopover(null); focusSheet(); }}>
                  <span className="sheet-pop-item"><AlignGlyph kind="bottom" />Bottom</span>
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            className="sheet-tool-btn"
            aria-label="Wrap text"
            title="Wrap text"
            aria-pressed={!!alignment?.wrap_text}
            onClick={() => applyStyle("alignment.wrap_text", String(!alignment?.wrap_text))}
          >
            ↩
          </button>
          <button
            type="button"
            className="sheet-tool-btn"
            aria-label="Clear formatting"
            title="Clear formatting"
            onClick={clearFormatting}
          >
            T̸
          </button>
          <span className="doc-sep" />
          <div className="sheet-pop-wrap">
            <button
              type="button"
              className="sheet-tool-btn sheet-tool-fn"
              aria-label="Functions"
              title="Insert function"
              aria-haspopup="menu"
              aria-expanded={popover === "functions"}
              onClick={() => togglePopover("functions")}
            >
              Σ<ChevronIcon dir="down" size={10} className="sheet-tool-caret" />
            </button>
            {popover === "functions" && (
              <div className="sheet-pop sheet-pop-list sheet-pop-right" role="menu" aria-label="Quick functions">
                <div className="sheet-pop-label">Insert function</div>
                {QUICK_FUNCTIONS.map((item) => (
                  <button
                    key={item.name}
                    type="button"
                    role="menuitem"
                    onClick={() => insertQuickFunction(item.name, item.aggregate)}
                  >
                    <span className="sheet-fn-name">{item.name}</span>
                    <span className="sheet-pop-hint">{item.hint}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <span className="ml-auto" />
          <button
            type="button"
            className="sheet-ico"
            aria-label="Find & Replace"
            title={`Find & Replace (${MOD_KEY}H)`}
            aria-pressed={findOpen}
            onClick={() => (findOpen ? closeFind() : openFind(true))}
          >
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
              <circle cx="7" cy="7" r="4.25" />
              <line x1="10.2" y1="10.2" x2="13.5" y2="13.5" />
            </svg>
          </button>
          <button type="button" className="sheet-menu-btn" onClick={() => { setMobileView("grid"); save.current(encode(model)); }} hidden>
            Save
          </button>
          <button type="button" className="sheet-menu-btn sheet-viz-btn" onClick={openVisualize} title="Preview the selected range as a chart or dashboard">
            ▥ Visualize
          </button>
        </div>
      )}
      {similar.length > 0 && (
        <div className="sheet-warning" role="status">
          <span>
            ⚠ {similar.map((g) => g.map((x) => `“${x.name}”`).join(" and ")).join("; ")} look alike. Rename one so it is clear which is which.
          </span>
          {renaming ? (
            <span className="sheet-rename">
              <input
                autoFocus
                aria-label="New sheet name"
                value={renaming.value}
                onChange={(e) => setRenaming({ ...renaming, value: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter") renameSheet();
                  if (e.key === "Escape") setRenaming(null);
                }}
              />
              <button type="button" onClick={renameSheet}>Rename</button>
              <button type="button" onClick={() => setRenaming(null)}>Cancel</button>
            </span>
          ) : (
            <button type="button" onClick={() => setRenaming({ index: similar[0][0].index, value: similar[0][0].name.replace(/\s+/g, " ").trim() })}>
              Rename {similar[0][0].name}…
            </button>
          )}
        </div>
      )}
      {(phone || mobileView !== "grid") && (
        <div className="sheet-mobile-bar" role="tablist" aria-label="Spreadsheet view">
          {(["grid", "records", "form"] as const).map((v) => (
            <button key={v} type="button" role="tab" aria-selected={mobileView === v} onClick={() => { setFormatOpen(false); setMenu(null); setMobileView(v); }}>
              {v === "grid" ? "Grid" : v === "records" ? "Records" : "Form"}
            </button>
          ))}
          <span className="ml-auto" />
          {mobileView === "grid" && (
            <>
              <button type="button" className="sheet-mobile-fit" onClick={toggleFit} aria-pressed={fit}>
                Fit
              </button>
              <button type="button" className="sheet-mobile-viz" onClick={openVisualize}>
                ▥ Visualize
              </button>
            </>
          )}
        </div>
      )}
      <div ref={stage} className="sheet-stage" data-view={mobileView} data-painter={painterStyle ? "true" : undefined}>
        <Canvas key={modelKey} model={model} redraw={redraw} />
        {painterStyle && (
          <div className="sheet-painter-banner" role="status">
            <span>Format painter active — click or drag cells</span>
            <button type="button" onClick={() => setPainterStyle(null)}>Cancel</button>
          </div>
        )}
        {findOpen && (
          <div className="sheet-find" role="dialog" aria-label="Find and Replace">
            <div className="sheet-find-row">
              <input
                ref={findInputRef}
                type="text"
                aria-label="Find text"
                placeholder="Find in sheet…"
                value={findQuery}
                onChange={(e) => setFindQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") { e.preventDefault(); closeFind(); }
                  if (e.key === "Enter") findNext(e.shiftKey ? -1 : 1);
                }}
              />
              <span className="sheet-find-count">
                {findQuery ? (findMatches.length ? `${findIndex + 1} of ${findMatches.length}` : "No matches") : ""}
              </span>
              <button type="button" className="sheet-find-ico" aria-label="Previous match" title="Previous (Shift+Enter)" disabled={!findMatches.length} onClick={() => findNext(-1)}>
                ↑
              </button>
              <button type="button" className="sheet-find-ico" aria-label="Next match" title="Next (Enter)" disabled={!findMatches.length} onClick={() => findNext(1)}>
                ↓
              </button>
              <button type="button" className="sheet-find-ico" aria-label="Close Find" onClick={closeFind}>
                ×
              </button>
            </div>
            {findExpanded && (
              <div className="sheet-find-row">
                <input
                  type="text"
                  aria-label="Replace with"
                  placeholder="Replace with…"
                  value={findReplace}
                  onChange={(e) => setFindReplace(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") { e.preventDefault(); closeFind(); }
                    if (e.key === "Enter") doReplaceCurrent();
                  }}
                />
              </div>
            )}
            <div className="sheet-find-opts">
              <select
                aria-label="Search scope"
                value={findOpts.scope}
                onChange={(e) => setFindOpts((o) => ({ ...o, scope: e.target.value as "sheet" | "all" }))}
              >
                <option value="sheet">This sheet</option>
                <option value="all">All sheets</option>
              </select>
              <label>
                <input
                  type="checkbox"
                  checked={findOpts.matchCase}
                  onChange={(e) => setFindOpts((o) => ({ ...o, matchCase: e.target.checked }))}
                />
                Case
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={findOpts.matchEntireCell}
                  onChange={(e) => setFindOpts((o) => ({ ...o, matchEntireCell: e.target.checked }))}
                />
                Entire cell
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={findOpts.searchFormulas}
                  onChange={(e) => setFindOpts((o) => ({ ...o, searchFormulas: e.target.checked }))}
                />
                Formulas
              </label>
            </div>
            <div className="sheet-find-actions">
              {findExpanded ? (
                <>
                  <button type="button" disabled={!findMatches.length} onClick={doReplaceCurrent}>
                    Replace
                  </button>
                  <button type="button" className="primary" disabled={!findMatches.length} onClick={doReplaceAll}>
                    Replace all
                  </button>
                </>
              ) : (
                <button type="button" onClick={() => setFindExpanded(true)}>
                  Replace…
                </button>
              )}
              {findMatches[findIndex] && findOpts.scope === "all" && (
                <span className="ml-auto font-mono text-[10.5px] text-muted">
                  {findMatches[findIndex].sheetName}!{findMatches[findIndex].address}
                </span>
              )}
            </div>
          </div>
        )}
        {mobileView === "records" && <MobileRecords model={model} tick={recordVersion + redraw} onChanged={() => { commit(); setRecordVersion((t) => t + 1); }} />}
        {mobileView === "form" && <MobileForm model={model} tick={recordVersion + redraw} onChanged={() => { commit(); setRecordVersion((t) => t + 1); }} />}
        {assist && (
          <div className="formula-assist" role="status" aria-live="polite">
            <button type="button" className="formula-assist-close" aria-label="Dismiss formula help" onClick={() => setAssist(null)}>
              ×
            </button>
            {assist.info ? (
              <>
                <strong>{assist.fn}</strong>
                <code>{assist.info.syntax}</code>
                <span>{assist.info.about}</span>
                <em>e.g. {assist.info.example}</em>
              </>
            ) : assist.fn ? (
              <>
                <span>
                  <strong>{assist.fn}</strong> isn't in the quick reference. Check the spelling or try a common one:
                </span>
                <span className="formula-names">{assist.names.join(", ")}</span>
              </>
            ) : (
              <>
                <span>Type a formula after = — common functions:</span>
                <span className="formula-names">{assist.names.join(", ")}</span>
              </>
            )}
          </div>
        )}
        {viz && (
          <Visualize
            sel={viz.sel}
            suggested={viz.suggested}
            onClose={() => setViz(null)}
            onSelectData={() => {
              setViz(null);
              flash("Drag over the numbers you want to chart, then tap Visualize");
            }}
          />
        )}
      </div>
      <div className="sheet-stats" role="status" aria-live="off">
        <span className="font-mono">{sel ? address(sel) : "—"}</span>
        {sel?.single ? (
          <span className="truncate">{sel.cells[0]?.text || "Empty cell"}</span>
        ) : (
          <span>{selRows}×{selCols}{selCols > 1 || selRows > 1 ? " selected" : ""}</span>
        )}
        {stats ? (
          <span className="sheet-stats-nums">
            <span><b>Sum</b> {fmtNum(stats.sum)}</span>
            <span><b>Avg</b> {fmtNum(stats.avg)}</span>
            <span><b>Median</b> {fmtNum(stats.median)}</span>
            <span><b>Numeric</b> {formatNumericCount(stats.count, selRows * selCols)}</span>
            <span><b>Min</b> {fmtNum(stats.min)}</span>
            <span><b>Max</b> {fmtNum(stats.max)}</span>
          </span>
        ) : (
          <span className="sheet-stats-hint">{selectionHint || "Select cells to see sum, average, median, count, min and max"}</span>
        )}
        <span className="sheet-toast" role="status" aria-live="polite">
          {notice}
        </span>
      </div>
      {phone && mobileView === "grid" && (
        <div className="sheet-bottom-panel" aria-label="Cell actions">
          <button type="button" className="sheet-bottom-format" aria-expanded={formatOpen} onClick={() => setFormatOpen((v) => !v)}>
            <b>{sel?.single ? `${col(sel.left - 1)}${sel.top}` : sel ? `${selRows}×${selCols}` : "Cell"}</b>
            <span>{formatOpen ? "Done" : "Format"}</span>
          </button>
          <span className="sheet-bottom-summary font-mono" data-range={(!sel?.single && (stats || selectionHint)) ? true : undefined} data-incomplete={summary === "too-large" || undefined}>
            {sel?.single ? sel.cells[0]?.text || "Empty cell" : stats ? (
              <>
                <span>Numeric {formatNumericCount(stats.count, selRows * selCols)}</span>
                <span>Sum {fmtNum(stats.sum)}</span>
                <span>Avg {fmtNum(stats.avg)}</span>
                <span>Median {fmtNum(stats.median)}</span>
              </>
            ) : selectionHint}
          </span>
          {menuBtn("file", "File")}
          {menuBtn("insert", "Insert")}
          {menuBtn("data", "Data")}
          {menuBtn("view", "View")}
          {formatOpen && (
            <div className="sheet-bottom-sheet" role="group" aria-label="Formatting">
              <div className="sheet-bottom-row">
                <select aria-label="Cell font size" value={String(currentFontSize)} onChange={(e) => applyStyle("font.size", e.target.value)}>
                  {[8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36].map((n) => <option key={n} value={n}>{n} pt</option>)}
                </select>
                <button type="button" onClick={() => applyStyle("alignment.wrap_text", String(!alignment?.wrap_text))} aria-pressed={!!alignment?.wrap_text}>
                  Wrap
                </button>
                <button type="button" onClick={clearFormatting}>
                  Clear fmt
                </button>
              </div>
              <div className="sheet-bottom-row">
                <button type="button" aria-pressed={!!font?.b} onClick={() => applyStyle("font.b", String(!font?.b))}>
                  <b>Bold</b>
                </button>
                <button type="button" aria-pressed={!!font?.i} onClick={() => applyStyle("font.i", String(!font?.i))}>
                  <i>Italic</i>
                </button>
                <button type="button" aria-pressed={!!font?.u} onClick={() => applyStyle("font.u", String(!font?.u))}>
                  <u>Underline</u>
                </button>
                <button type="button" aria-pressed={!!font?.strike} onClick={() => applyStyle("font.strike", String(!font?.strike))}>
                  <s>Strike</s>
                </button>
              </div>
              <div className="sheet-bottom-row">
                <button type="button" aria-pressed={alignment?.horizontal === "left"} onClick={() => applyStyle("alignment.horizontal", "left")}>
                  Left
                </button>
                <button type="button" aria-pressed={alignment?.horizontal === "center"} onClick={() => applyStyle("alignment.horizontal", "center")}>
                  Center
                </button>
                <button type="button" aria-pressed={alignment?.horizontal === "right"} onClick={() => applyStyle("alignment.horizontal", "right")}>
                  Right
                </button>
                <button type="button" aria-pressed={numFmt === FMT.currency} onClick={() => applyStyle("num_fmt", FMT.currency)}>
                  $
                </button>
                <button type="button" aria-pressed={numFmt === FMT.percent} onClick={() => applyStyle("num_fmt", FMT.percent)}>
                  %
                </button>
                <button type="button" onClick={() => { setFormatOpen(false); openVisualize(); }}>
                  ▥
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}

/** Read-only viewer for a shared spreadsheet link. */
export function SheetsView({ data }: { data: WorkbookData & { name: string } }) {
  const [model, setModel] = useState<Model>();
  const [error, fail] = useState("");
  useEffect(() => {
    let closed = false;
    let book: Model | undefined;
    void initialize()
      .then(() => init())
      .then(() => {
        if (closed) return;
        book = openWorkbook(data);
        book.flushSendQueue();
        setModel(book);
      })
      .catch(() => fail("Could not open this workbook."));
    return () => {
      closed = true;
      book?.free();
    };
  }, []);
  if (!model) return <p role="status">{error || "Opening spreadsheet…"}</p>;
  function exportFile(format: "xlsx" | "csv") {
    if (!model) return;
    try {
      if (format === "xlsx") {
        download(
          data.name + ".xlsx",
          new Blob([new Uint8Array(model.toXlsx())], {
            type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          }),
        );
      } else {
        const sheet = model.getSelectedSheet();
        download(
          model.getWorksheetsProperties()[sheet].name + ".csv",
          new Blob([csv(sheetValues(model, sheet))], { type: "text/csv" }),
        );
      }
    } catch {
      fail("Could not export this workbook.");
    }
  }
  return (
    <>
      {error && (
        <div role="alert">
          {error}{" "}
          <button type="button" onClick={() => fail("")}>
            Dismiss
          </button>
        </div>
      )}
      <div className="tools sheet-actions sheet-view-actions">
        <span className="view-badge">Read only</span>
        <button type="button" onClick={() => exportFile("xlsx")}>
          Download XLSX
        </button>
        <button type="button" onClick={() => exportFile("csv")}>
          Download values · CSV
        </button>
        <button type="button" onClick={() => void downloadSelection(model, "selection-csv", fail)}>
          Download selection · CSV
        </button>
        <button type="button" onClick={() => void downloadSelection(model, "png", fail)}>
          Download selection · PNG
        </button>
      </div>
      <Canvas model={model} canEdit={false} />
    </>
  );
}
