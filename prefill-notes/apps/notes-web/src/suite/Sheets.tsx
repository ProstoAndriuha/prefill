import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { IronCalc, init, darkThemeVariables } from "@ironcalc/workbook";
import type { Model } from "@ironcalc/wasm-xlsx";
import "@ironcalc/workbook/style.css";
import { EditorGlyph } from "./EditorGlyph";
import { addView, encode, initialize, openWorkbook, sheetValues, toggleFreeze, type WorkbookData } from "./workbook";
import { col, csv, parseCSV, selectionCsv, selectionSummary } from "./grid";
import { formatNumericCount } from "./sheet-stats";
import { MAX_CHART_CELLS, populatedBlock, readSelection, selectionFromRange, vizFrom, type Selection } from "./viz";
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

// Keep the canvas and its editing state stable across autosaves and usage updates.
const Canvas = memo(function Canvas({ model, canEdit = true }: { model: Model; canEdit?: boolean }) {
  const [root, mount] = useState<HTMLDivElement | null>(null);
  const [theme, setTheme] = useState(palette);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(palette()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-accent"] });
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={mount} className="sheet-canvas">
      {root && <IronCalc model={model} rootContainer={root} themeVariables={theme} canEdit={canEdit} />}
    </div>
  );
});

const FMT = { general: "general", currency: '"$"#,##0.00', percent: "0.00%" };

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
const numericText = (v: string) => /^[\s$€£¥]?[-+(]?[\d,.]+[)%]?$/.test(v.trim());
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
  SORT: { syntax: "SORT(array, [sort_index], [sort_order], [by_col])", about: "Returns a sorted copy of a range. Linked sheets use this so rows update when the source changes.", example: "=SORT(A2:D20,2,-1)" },
  FILTER: { syntax: "FILTER(array, include, [if_empty])", about: "Returns the rows of a range that meet a condition.", example: '=FILTER(A2:D20,E2:E20="Paid","No matches")' },
  PMT: { syntax: "PMT(rate, nper, pv, [fv], [type])", about: "Calculates the regular payment for a loan or savings plan.", example: "=PMT(0.05/12,36,-12000)" },
};

function formulaHelp(text: string): { fn?: string; info?: { syntax: string; about: string; example: string }; names: string[] } | null {
  if (!/^\s*=/.test(text)) return null;
  const m = /([A-Za-z][A-Za-z0-9.]*)\s*\([^()]*$/.exec(text);
  const name = m ? m[1].toUpperCase() : null;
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

// ── the Visualize panel: charts & one-click data visualisations from the selected range

const VIZ_TYPES = [
  ["bar", "Bar chart"],
  ["line", "Line chart"],
  ["progress", "Progress tracker"],
  ["heatmap", "Heatmap"],
  ["sparkline", "Sparkline"],
  ["status", "Status chips"],
] as const;
type VizType = (typeof VIZ_TYPES)[number][0];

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
  const max = Math.max(1, ...data.values.map((v) => Math.abs(v)));
  const min = Math.min(0, ...data.values);
  const W = 520,
    H = 230,
    padL = 44,
    padB = 34,
    padT = 14,
    padR = 10;
  const plotW = W - padL - padR,
    plotH = H - padT - padB;
  const scaleY = (v: number) => padT + plotH - ((v - min) / (max - min || 1)) * plotH;
  const palette = ["#E6BE58", "#E89570", "#69BE89", "#72A8E8", "#A48BEA", "#4DC5B1"];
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
            disabled={!numeric && !["status", "progress"].includes(id)}
            title={!numeric && !["status", "progress"].includes(id) ? "Needs numbers — select a range that includes numeric cells" : undefined}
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
              <span key={i} className="viz-chip" style={{ borderColor: palette[i % palette.length] }}>
                <i style={{ background: palette[i % palette.length] }} />
                {t}
              </span>
            ))}
            {!data.texts.length && <p className="preview-note">Select a range with numbers to see charts, progress bars and heatmaps.</p>}
            {!numeric && (
              <div className="viz-need-data">
                <p>Bar, line, progress, heatmap and sparkline need numbers. Text-only ranges work with Status chips.</p>
                {onSelectData && (
                  <button type="button" className="viz-select-data" onClick={onSelectData}>
                    Select data
                  </button>
                )}
              </div>
            )}
          </div>
        ) : type === "bar" ? (
          <svg viewBox={`0 0 ${W} ${H}`} className="viz-svg" role="img" aria-label="Bar chart preview">
            {[0, 0.5, 1].map((t) => {
              const v = min + (max - min) * t;
              const y = scaleY(v);
              return (
                <g key={t}>
                  <line x1={padL} x2={W - padR} y1={y} y2={y} stroke="var(--color-hair)" strokeDasharray="2 3" />
                  <text x={padL - 6} y={y + 3} textAnchor="end" className="viz-axis">{Math.abs(v) >= 1000 ? Math.round(v / 100) / 10 + "k" : Math.round(v * 10) / 10}</text>
                </g>
              );
            })}
            {data.values.map((v, i) => {
              const bw = Math.max(6, Math.min(46, plotW / data.values.length - 8));
              const x = padL + (i + 0.5) * (plotW / data.values.length) - bw / 2;
              const y = scaleY(Math.max(0, v));
              const h = Math.max(1, Math.abs(scaleY(v) - scaleY(0)));
              return (
                <g key={i}>
                  <rect x={x} y={Math.min(y, scaleY(0))} width={bw} height={h} fill={palette[i % palette.length]} stroke="var(--color-ink)" />
                  <text x={x + bw / 2} y={H - padB + 15} textAnchor="middle" className="viz-axis">{data.labels[i]?.slice(0, 9) ?? ""}</text>
                </g>
              );
            })}
          </svg>
        ) : type === "line" || type === "sparkline" ? (
          <svg viewBox={type === "sparkline" ? `0 0 ${W} 90` : `0 0 ${W} ${H}`} className="viz-svg" role="img" aria-label="Line chart preview">
            {type === "line" &&
              [0, 0.5, 1].map((t) => {
                const v = min + (max - min) * t;
                const y = scaleY(v);
                return (
                  <g key={t}>
                    <line x1={padL} x2={W - padR} y1={y} y2={y} stroke="var(--color-hair)" strokeDasharray="2 3" />
                    <text x={padL - 6} y={y + 3} textAnchor="end" className="viz-axis">{Math.round(v * 10) / 10}</text>
                  </g>
                );
              })}
            <polyline
              fill="none"
              stroke="var(--color-ink)"
              strokeWidth={2}
              points={data.values.map((v, i) => `${padL + (data.values.length === 1 ? plotW / 2 : (i / (data.values.length - 1)) * plotW)},${type === "sparkline" ? 70 - ((v - min) / (max - min || 1)) * 55 : scaleY(v)}`).join(" ")}
            />
            {data.values.map((v, i) => (
              <g key={i}>
                <circle cx={padL + (data.values.length === 1 ? plotW / 2 : (i / (data.values.length - 1)) * plotW)} cy={type === "sparkline" ? 70 - ((v - min) / (max - min || 1)) * 55 : scaleY(v)} r={3} fill="var(--brand, var(--color-ink))" stroke="var(--color-ink)" />
                {type === "line" && (
                  <text x={padL + (data.values.length === 1 ? plotW / 2 : (i / (data.values.length - 1)) * plotW)} y={H - padB + 15} textAnchor="middle" className="viz-axis">{data.labels[i]?.slice(0, 9) ?? ""}</text>
                )}
              </g>
            ))}
          </svg>
        ) : type === "progress" ? (
          <div className="viz-progress">
            {data.values.map((v, i) => (
              <div key={i} className="viz-progress-row">
                <span className="w-28 truncate font-mono text-[11.5px]">{data.labels[i]}</span>
                <span className="viz-bar">
                  <i style={{ width: `${Math.max(2, Math.min(100, (Math.abs(v) / max) * 100))}%`, background: palette[i % palette.length] }} />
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
                <div key={i} style={{ background: `color-mix(in srgb, ${palette[i % palette.length]} ${Math.round(18 + t * 70)}%, var(--color-paper))` }} title={`${data.labels[i]}: ${v}`}>
                  <b>{Math.round(v)}</b>
                  <span>{data.labels[i]?.slice(0, 9)}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="viz-status">
            {data.labels.map((label, i) => (
              <span key={i} className="viz-chip" style={{ borderColor: palette[i % palette.length] }}>
                <i style={{ background: palette[i % palette.length] }} />
                {label} · {data.values[i] ?? ""}
              </span>
            ))}
          </div>
        )}
        {numeric && data.series.length > 1 && type === "bar" && (
          <div className="viz-legend">
            {data.series.map((s, i) => (
              <span key={s.name}>
                <i style={{ background: palette[i % palette.length] }} />
                {s.name}: {Math.round(s.values.reduce((a, b) => a + b, 0) * 100) / 100}
              </span>
            ))}
          </div>
        )}
        <p className="preview-note">
          {type === "bar" || type === "line" ? "Recommended for comparing values across categories." : type === "progress" ? "Best for targets and completion." : type === "heatmap" ? "Shows concentration at a glance." : type === "sparkline" ? "A compact trend for dashboards." : "Quick status summary of the selected rows."}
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
  // Only load a draft when changing records. Selection polling must never reset typing.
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
      // Unchanged cells may contain formulas behind their displayed values.
      const value = form[col(c - 1)] ?? "";
      if (value !== cell(current, c)) model.setUserInput(sheet, current, c, value);
    }
    setSaved(index === "new" ? `Added as row ${current}` : `Saved row ${current}`);
    if (index === "new") setIndex(current);
    onChanged();
  };
  return (
    <div className="mobile-records mobile-form">
      <div className="mobile-records-head">
        <div className="flex items-center gap-1.5">
          <button type="button" className="h-8 border border-ink px-2.5" aria-label="Previous record" disabled={index === "new" ? records.length === 0 : pos <= 0} onClick={() => { const p = index === "new" ? records.length - 1 : pos - 1; if (p >= 0) setIndex(records[p]); }}>‹</button>
          <span className="font-mono text-[11.5px] text-muted">{index === "new" ? "New record" : `Record ${pos + 1} of ${records.length}`}</span>
          <button type="button" className="h-8 border border-ink px-2.5" aria-label="Next record" disabled={index === "new" ? true : pos >= records.length - 1} onClick={() => { if (index !== "new" && pos < records.length - 1) setIndex(records[pos + 1]); }}>›</button>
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
  const [revision, refresh] = useState(0);
  const [error, fail] = useState("");
  const [notice, setNotice] = useState("");
  const [, setTick] = useState(0);
  const [recordVersion, setRecordVersion] = useState(0);
  const [menu, setMenu] = useState<string | null>(null);
  const [viz, setViz] = useState<{ sel: Selection; suggested: boolean } | null>(null);
  const [mobileView, setMobileView] = useState<"grid" | "records" | "form">("grid");
  const [fit, setFit] = useState(false);
  const [formatOpen, setFormatOpen] = useState(false);
  /** Fit is a viewing preference: the fitted widths are never saved, and the originals come back when it is turned off. */
  const fitRef = useRef<{ sheet: number; lastCol: number; widths: number[]; target: number } | null>(null);
  const [assist, setAssist] = useState<ReturnType<typeof formulaHelp>>(null);
  const [renaming, setRenaming] = useState<{ index: number; value: string } | null>(null);
  const noticeTimer = useRef(0);
  const initial = useRef(data);
  const save = useRef(change);
  save.current = change;
  const stage = useRef<HTMLDivElement>(null);
  const importInput = useRef<HTMLInputElement>(null);
  const modelRef = useRef<Model | undefined>(undefined);
  modelRef.current = model;
  const flash = useCallback((text: string, target?: Element | null) => {
    setNotice(text);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(""), 1800);
    if (target) burstOn(target, { count: 16, distance: 44, size: 4 });
  }, []);
  useEffect(() => () => clearTimeout(noticeTimer.current), []);

  /** Encode the workbook with the original column widths, even while Fit is changing them on screen. */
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

  /** Save the whole workbook right away after an action that edits the model directly. */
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
        // The local edit queue encodes an empty list as one zero byte. Never transmit diffs.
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
    // Capture edits before navigation, including keyboard saves and app switches.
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
  }, []);

  // The selection summary and contextual panel refresh on the same gentle beat as clicks and keys.
  useEffect(() => {
    if (!model) return;
    const beat = () => setTick((t) => t + 1);
    const names = ["pointerup", "keyup", "click", "focusout", "paste"];
    names.forEach((n) => window.addEventListener(n, beat, true));
    const timer = window.setInterval(beat, 500);
    return () => {
      names.forEach((n) => window.removeEventListener(n, beat, true));
      clearInterval(timer);
    };
  }, [model]);

  // Close toolbar menus on an outside click or Escape.
  useEffect(() => {
    if (!menu) return;
    const off = (e: PointerEvent) => {
      if (!(e.target as Element | null)?.closest(".sheet-menu-wrap")) setMenu(null);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setMenu(null);
    addEventListener("pointerdown", off, true);
    addEventListener("keydown", esc);
    return () => {
      removeEventListener("pointerdown", off, true);
      removeEventListener("keydown", esc);
    };
  }, [menu]);

  // Formula assistant: watch what is typed in the formula bar.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const onInput = (e: Event) => {
      const t = e.target as HTMLElement | null;
      if (!t || !t.closest(".ic-formula-bar-formula-container")) return;
      const value = (t as HTMLInputElement).value ?? "";
      setAssist(formulaHelp(value));
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAssist(null);
    };
    el.addEventListener("input", onInput, true);
    window.addEventListener("keydown", onKey);
    return () => {
      el.removeEventListener("input", onInput, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [model]);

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
        refresh((n) => n + 1);
        fail("");
        flash("Linked sheet created");
        commit();
      } catch (err) {
        fail(err instanceof Error ? err.message : "Could not create the linked sheet.");
      }
    },
    [commit, flash],
  );

  const openVisualize = useCallback(() => {
    const book = modelRef.current;
    if (!book) return;
    let sel = readSelection(book);
    if (!sel) return;
    let suggested = false;
    // With a single cell selected, suggest the block of data around it so charts work right away.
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
    refresh((r) => r + 1);
    commit();
  }, [commit]);

  // Register the actions the mast's File menu and command palette need.
  useEffect(() => {
    if (!register) return;
    register({ exportFile, addView: doView, openVisualize, newSheet: addSheet });
    return () => register(null);
  }, [register, exportFile, doView, openVisualize, addSheet]);

  if (!model) return <p role="status" className="p-4">{error || "Opening spreadsheet…"}</p>;

  const sel = readSelection(model);
  const st = styleOf(model);
  const font = st?.style.font;
  const alignment = st?.style.alignment;
  const numFmt = st?.style.num_fmt ?? "general";
  const sheetIndex = model.getSelectedSheet();
  const sheetNames = model.getWorksheetsProperties().map((s) => s.name);
  const similar = similarSheetGroups(sheetNames);
  const gridLines = model.getShowGridLines(sheetIndex);
  const frozenRow = model.getFrozenRowsCount(sheetIndex) > 0;
  const frozenColumn = model.getFrozenColumnsCount(sheetIndex) > 0;
  const selCols = sel ? sel.right - sel.left + 1 : 1;
  const selRows = sel ? sel.bottom - sel.top + 1 : 1;
  const summary = sel ? selectionSummary(sel.cells, selRows * selCols) : null;
  const stats = summary === "too-large" ? null : summary;
  const selectionHint = summary === "too-large" ? "Selection too large to summarize" : "";
  const fmtNum = (n: number) => (Math.abs(n) >= 1000 ? n.toLocaleString("en-US", { maximumFractionDigits: 2 }) : String(Math.round(n * 100) / 100));
  const applyStyle = (path: string, value: string) => {
    try {
      model.updateRangeStyle(area(model), path, value);
      setTick((t) => t + 1);
      commit();
    } catch {
      fail("That formatting could not be applied to this selection.");
    }
    setMenu(null);
  };
  const freeze = (axis: "row" | "column") => {
    try {
      toggleFreeze(model, axis);
      refresh((r) => r + 1);
      commit();
    } catch {
      fail("Could not change frozen panes.");
    }
    setMenu(null);
  };
  const importTable = async (file: File) => {
    try {
      if (!/\.(csv|tsv)$/i.test(file.name) || file.size > 2 * 1024 * 1024) throw Error("Choose a CSV or TSV file under 2 MB.");
      const rows = parseCSV(await file.text(), /\.tsv$/i.test(file.name) ? "\t" : ",");
      if (rows.reduce((n, row) => n + row.length, 0) > 100000 || rows.some((row) => row.length > 16384) || rows.length > 1048576)
        throw Error("This table is too large to import here.");
      const book = modelRef.current;
      if (!book) return;
      const names = book.getWorksheetsProperties().map((s) => s.name.toLowerCase());
      const base = file.name.replace(/\.(csv|tsv)$/i, "").replace(/[\\/\[\]:*?]/g, " ").trim().slice(0, 27) || "Imported";
      let name = base, suffix = 2;
      while (names.includes(name.toLowerCase())) name = base + " (" + suffix++ + ")";
      const index = names.length;
      const previous = book.getSelectedSheet();
      book.newSheet();
      try {
        book.renameSheet(index, name);
        book.pauseEvaluation();
        try {
          rows.forEach((row, r) => row.forEach((value, c) => {
            if (value !== "") {
              const literal = /^(?:0\d+|\d{16,})$/.test(value);
              book.setUserInput(index, r + 1, c + 1, literal ? "'" + value : value);
            }
          }));
        } finally { book.resumeEvaluation(); }
        book.evaluate();
        book.setSelectedSheet(index);
      } catch (error) {
        book.deleteSheet(index);
        book.setSelectedSheet(previous);
        throw error;
      }
      refresh((r) => r + 1);
      commit();
      flash("Table imported into " + name);
    } catch (error) {
      fail(error instanceof Error ? error.message : "Could not import the table.");
    }
  };
  const toggleFit = () => {
    const book = modelRef.current;
    if (!book) return;
    // Turning Fit off puts the original column widths back; nothing was saved, so nothing to undo.
    if (fitRef.current) {
      restoreFit(book, fitRef.current);
      fitRef.current = null;
      setFit(false);
      refresh((r) => r + 1);
      flash("Original column widths restored");
      setMenu(null);
      return;
    }
    // Measure every column that holds data on this sheet.
    const rows = new Set<number>();
    for (let r = 1; r <= 60; r++) rows.add(r);
    try {
      for (const r of Array.from(book.getRowsWithData(sheetIndex, 1))) if (r >= 1 && r <= 400) rows.add(r);
    } catch {
      /* ignore */
    }
    let lastCol = 1;
    for (const r of rows) {
      try {
        for (const c of Array.from(book.getColumnsWithData(sheetIndex, r))) lastCol = Math.max(lastCol, c);
      } catch {
        /* ignore */
      }
    }
    lastCol = Math.min(16, Math.max(1, lastCol));
    const width = stage.current?.querySelector<HTMLElement>(".sheet-canvas")?.clientWidth ?? window.innerWidth;
    const target = Math.floor((width - 54) / lastCol);
    if (phone && target < 72) {
      // Squeezing this many columns would cut the numbers in half; Records keeps every value whole.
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
    refresh((r) => r + 1);
    setMenu(null);
  };
  const renameSheet = () => {
    if (!renaming) return;
    const name = renaming.value.trim();
    if (!name) return;
    try {
      model.renameSheet(renaming.index, name);
      setRenaming(null);
      refresh((r) => r + 1);
      commit();
    } catch (e) {
      fail(e instanceof Error ? e.message : "That sheet name can't be used.");
    }
  };
  const menuBtn = (id: string, label: string) => (
    <div className="sheet-menu-wrap">
      <button type="button" className="sheet-menu-btn" aria-haspopup="menu" aria-expanded={menu === id} onClick={() => { setFormatOpen(false); setMenu((m) => (m === id ? null : id)); }}>
        {label}
      </button>
      {menu === id && menus(id)}
    </div>
  );
  const menus = (id: string) =>
    id === "file" ? (
      <div className="doc-menu sheet-menu" role="menu" aria-label="File">
        <button type="button" role="menuitem" onClick={() => { setMenu(null); importInput.current?.click(); }}>Import CSV or TSV as new sheet…</button>
        <button type="button" role="menuitem" onClick={() => { save.current(encodeStable()); flash("Saved"); setMenu(null); }}>Save now</button>
        <div className="doc-menu-sep" />
        <div className="doc-menu-label">Download</div>
        <button type="button" role="menuitem" onClick={() => { exportFile("xlsx"); setMenu(null); }}>Excel (.xlsx)</button>
        <button type="button" role="menuitem" onClick={() => { exportFile("csv"); setMenu(null); }}>CSV (.csv)</button>
        <button type="button" role="menuitem" onClick={() => { exportFile("selection-csv"); setMenu(null); }}>Selection (.csv)</button>
        <button type="button" role="menuitem" onClick={() => { exportFile("png"); setMenu(null); }}>Selection (.png)</button>
      </div>
    ) : id === "edit" ? (
      <div className="doc-menu sheet-menu" role="menu" aria-label="Edit">
        <button type="button" role="menuitem" onClick={() => { try { model.undo(); refresh((r) => r + 1); commit(); } catch { /* ignore */ } setMenu(null); }}>Undo</button>
        <button type="button" role="menuitem" onClick={() => { try { model.redo(); refresh((r) => r + 1); commit(); } catch { /* ignore */ } setMenu(null); }}>Redo</button>
      </div>
    ) : id === "format" ? (
      <div className="doc-menu sheet-menu" role="menu" aria-label="Format">
        <button type="button" role="menuitemcheckbox" aria-checked={!!font?.b} onClick={() => applyStyle("font.b", String(!font?.b))}><b>B</b> Bold</button>
        <button type="button" role="menuitemcheckbox" aria-checked={!!font?.i} onClick={() => applyStyle("font.i", String(!font?.i))}><i>I</i> Italic</button>
        <button type="button" role="menuitemcheckbox" aria-checked={!!font?.u} onClick={() => applyStyle("font.u", String(!font?.u))}><u>U</u> Underline</button>
        <button type="button" role="menuitemcheckbox" aria-checked={!!font?.strike} onClick={() => applyStyle("font.strike", String(!font?.strike))}>S̶ Strikethrough</button>
        <div className="doc-menu-sep" />
        <button type="button" role="menuitemradio" aria-checked={numFmt === FMT.currency} onClick={() => applyStyle("num_fmt", FMT.currency)}>$ Currency ($1,500.00)</button>
        <button type="button" role="menuitemradio" aria-checked={numFmt === FMT.percent} onClick={() => applyStyle("num_fmt", FMT.percent)}>% Percent (0.00%)</button>
        <button type="button" role="menuitemradio" aria-checked={numFmt === FMT.general} onClick={() => applyStyle("num_fmt", FMT.general)}>123 General number</button>
        <div className="doc-menu-sep" />
        <button type="button" role="menuitemradio" aria-checked={alignment?.horizontal === "left"} onClick={() => applyStyle("alignment.horizontal", "left")}>Align left</button>
        <button type="button" role="menuitemradio" aria-checked={alignment?.horizontal === "center"} onClick={() => applyStyle("alignment.horizontal", "center")}>Align centre</button>
        <button type="button" role="menuitemradio" aria-checked={alignment?.horizontal === "right"} onClick={() => applyStyle("alignment.horizontal", "right")}>Align right</button>
        <div className="doc-menu-sep" />
        <button type="button" role="menuitem" onClick={() => { try { model.rangeClearFormatting(sheetIndex, sel?.top ?? 1, sel?.left ?? 1, sel?.bottom ?? 1, sel?.right ?? 1); refresh((r) => r + 1); commit(); } catch { /* ignore */ } setMenu(null); }}>Clear formatting</button>
      </div>
    ) : id === "insert" ? (
      <div className="doc-menu sheet-menu" role="menu" aria-label="Insert">
        <button type="button" role="menuitem" onClick={() => { try { model.insertRows(sheetIndex, sel?.top ?? 1, 1); refresh((r) => r + 1); commit(); } catch { /* ignore */ } setMenu(null); }}>Row above</button>
        <button type="button" role="menuitem" onClick={() => { try { model.insertRows(sheetIndex, (sel?.bottom ?? 1) + 1, 1); refresh((r) => r + 1); commit(); } catch { /* ignore */ } setMenu(null); }}>Row below</button>
        <button type="button" role="menuitem" onClick={() => { try { model.insertColumns(sheetIndex, sel?.left ?? 1, 1); refresh((r) => r + 1); commit(); } catch { /* ignore */ } setMenu(null); }}>Column left</button>
        <button type="button" role="menuitem" onClick={() => { try { model.insertColumns(sheetIndex, (sel?.right ?? 1) + 1, 1); refresh((r) => r + 1); commit(); } catch { /* ignore */ } setMenu(null); }}>Column right</button>
        <div className="doc-menu-sep" />
        <button type="button" role="menuitem" onClick={() => { addSheet(); setMenu(null); }}>New sheet</button>
      </div>
    ) : id === "data" ? (
      <div className="doc-menu sheet-menu" role="menu" aria-label="Data">
        <div className="doc-menu-label">Create a new linked sheet</div>
        <button type="button" role="menuitem" onClick={() => { doView("ascending"); setMenu(null); }}>Sort A → Z (new sheet)</button>
        <button type="button" role="menuitem" onClick={() => { doView("descending"); setMenu(null); }}>Sort Z → A (new sheet)</button>
        <button type="button" role="menuitem" onClick={() => { doView("matching"); setMenu(null); }}>Filter by active cell (new sheet)</button>
        <p className="doc-menu-note">The original sheet stays unchanged; the new sheet follows your edits.</p>
        <div className="doc-menu-sep" />
        <button type="button" role="menuitem" onClick={() => { openVisualize(); setMenu(null); }}>Visualize selection…</button>
      </div>
    ) : (
      <div className="doc-menu sheet-menu" role="menu" aria-label="View">
        <button type="button" role="menuitemcheckbox" aria-checked={fit} onClick={toggleFit}>Fit data to screen</button>
        <button type="button" role="menuitemcheckbox" aria-checked={gridLines} onClick={() => { try { model.setShowGridLines(sheetIndex, !gridLines); refresh((r) => r + 1); commit(); } catch { /* ignore */ } setMenu(null); }}>Gridlines</button>
        <button type="button" role="menuitemcheckbox" aria-checked={frozenRow} onClick={() => freeze("row")}>Freeze header row</button>
        <button type="button" role="menuitemcheckbox" aria-checked={frozenColumn} onClick={() => freeze("column")}>Freeze first column</button>
        <div className="doc-menu-sep" />
        <div className="doc-menu-label">Spreadsheet view</div>
        <button type="button" role="menuitemradio" aria-checked={mobileView === "grid"} onClick={() => { setMobileView("grid"); setMenu(null); }}>Grid view</button>
        <button type="button" role="menuitemradio" aria-checked={mobileView === "records"} onClick={() => { setMobileView("records"); setMenu(null); }}>Records (cards)</button>
        <button type="button" role="menuitemradio" aria-checked={mobileView === "form"} onClick={() => { setMobileView("form"); setMenu(null); }}>Form view</button>
      </div>
    );

  return (
    <>
      <input ref={importInput} type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" hidden onChange={(e) => {
        const file = e.currentTarget.files?.[0];
        e.currentTarget.value = "";
        if (file) void importTable(file);
      }} />
      {error && (
        <div role="alert">
          {error}{" "}
          <button type="button" onClick={() => fail("")}>
            Dismiss
          </button>
        </div>
      )}
      {!phone && mobileView === "grid" && (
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
          <button type="button" className="sheet-ico" aria-label="Undo" title="Undo" onClick={() => { try { model.undo(); refresh((r) => r + 1); commit(); } catch { /* ignore */ } }}>
            <EditorGlyph name="undo" />
          </button>
          <button type="button" className="sheet-ico" aria-label="Redo" title="Redo" onClick={() => { try { model.redo(); refresh((r) => r + 1); commit(); } catch { /* ignore */ } }}>
            <EditorGlyph name="redo" />
          </button>
          <span className="doc-sep" />
          <span className="doc-quick" role="group" aria-label="Common formatting">
            <button type="button" aria-label="Bold" title="Bold" aria-pressed={!!font?.b} onClick={() => applyStyle("font.b", String(!font?.b))}><b>B</b></button>
            <button type="button" aria-label="Italic" title="Italic" aria-pressed={!!font?.i} onClick={() => applyStyle("font.i", String(!font?.i))}><i>I</i></button>
            <button type="button" aria-label="Underline" title="Underline" aria-pressed={!!font?.u} onClick={() => applyStyle("font.u", String(!font?.u))}><u>U</u></button>
            <button type="button" aria-label="Currency format" title="Currency" aria-pressed={numFmt === FMT.currency} onClick={() => applyStyle("num_fmt", FMT.currency)}>$</button>
            <button type="button" aria-label="Percent format" title="Percent" aria-pressed={numFmt === FMT.percent} onClick={() => applyStyle("num_fmt", FMT.percent)}>%</button>
          </span>
          <span className="doc-sep" />
          <select aria-label="Cell font size" value={String(font?.sz ?? 11)} onChange={(e) => applyStyle("font.size", e.target.value)}>
            {[8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
          <select aria-label="Cell alignment" value={alignment?.horizontal ?? "general"} onChange={(e) => applyStyle("alignment.horizontal", e.target.value)}>
            <option value="general">Alignment</option>
            <option value="left">Left</option><option value="center">Centre</option><option value="right">Right</option>
          </select>
          <select aria-label="Cell text colour" value="" onChange={(e) => applyStyle("font.color", e.target.value)}>
            <option value="">Text colour</option>
            <option value="#202124">Black</option><option value="#c5221f">Red</option><option value="#137333">Green</option><option value="#0b57d0">Blue</option>
          </select>
          <select aria-label="Cell fill colour" value="" onChange={(e) => applyStyle("fill.color", e.target.value)}>
            <option value="">Fill colour</option>
            <option value="#fff2cc">Yellow</option><option value="#d9ead3">Green</option><option value="#cfe2f3">Blue</option><option value="#f4cccc">Red</option>
          </select>
          <span className="doc-sep" />
          <span className="ml-auto" />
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
          {mobileView === "grid" && <>
          <button type="button" className="sheet-mobile-fit" onClick={toggleFit} aria-pressed={fit}>
            Fit
          </button>
          <button type="button" className="sheet-mobile-viz" onClick={openVisualize}>
            ▥ Visualize
          </button>
          </>}
        </div>
      )}
      <div ref={stage} className="sheet-stage" data-view={mobileView}>
        <Canvas key={revision} model={model} />
        {mobileView === "records" && <MobileRecords model={model} tick={recordVersion + revision} onChanged={() => { commit(); setRecordVersion((t) => t + 1); }} />}
        {mobileView === "form" && <MobileForm model={model} tick={recordVersion + revision} onChanged={() => { commit(); setRecordVersion((t) => t + 1); }} />}
        {assist && (
          <div className="formula-assist" role="status" aria-live="polite">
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
                <select aria-label="Cell font size" value={String(font?.sz ?? 11)} onChange={(e) => applyStyle("font.size", e.target.value)}>
                  {[8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36].map((n) => <option key={n} value={n}>{n} pt</option>)}
                </select>
                <select aria-label="Cell text colour" value="" onChange={(e) => applyStyle("font.color", e.target.value)}>
                  <option value="">Text colour</option><option value="#202124">Black</option><option value="#c5221f">Red</option><option value="#137333">Green</option><option value="#0b57d0">Blue</option>
                </select>
                <select aria-label="Cell fill colour" value="" onChange={(e) => applyStyle("fill.color", e.target.value)}>
                  <option value="">Fill colour</option><option value="#fff2cc">Yellow</option><option value="#d9ead3">Green</option><option value="#cfe2f3">Blue</option><option value="#f4cccc">Red</option>
                </select>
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
                <button type="button" aria-pressed={alignment?.horizontal === "left"} onClick={() => applyStyle("alignment.horizontal", "left")}>
                  Left
                </button>
                <button type="button" aria-pressed={alignment?.horizontal === "center"} onClick={() => applyStyle("alignment.horizontal", "center")}>
                  Centre
                </button>
                <button type="button" aria-pressed={alignment?.horizontal === "right"} onClick={() => applyStyle("alignment.horizontal", "right")}>
                  Right
                </button>
              </div>
              <div className="sheet-bottom-row">
                <button type="button" aria-pressed={numFmt === FMT.currency} onClick={() => applyStyle("num_fmt", FMT.currency)}>
                  $ Currency
                </button>
                <button type="button" aria-pressed={numFmt === FMT.percent} onClick={() => applyStyle("num_fmt", FMT.percent)}>
                  % Percent
                </button>
                <button type="button" aria-pressed={numFmt === FMT.general} onClick={() => applyStyle("num_fmt", FMT.general)}>
                  123 General
                </button>
                <button type="button" onClick={() => { setFormatOpen(false); openVisualize(); }}>
                  ▥ Visualize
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
