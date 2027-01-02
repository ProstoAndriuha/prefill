import { useState } from "react";
import { COLOR_PALETTE } from "./sheet-format";
import { Model } from "@ironcalc/wasm-xlsx";
import { activeFormulaFunction } from "./sheets-find";
export function AlignGlyph({ kind }: { kind: "left" | "center" | "right" | "top" | "middle" | "bottom" }) {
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

export function styleOf(model: Model) {
  try {
    const v = model.getSelectedView();
    return model.getCellStyle(v.sheet, v.row, v.column);
  } catch {
    return null;
  }
}


export const SUMMARY_ROW = /^(grand\s+)?(total|totals|subtotal|subtotals|sum|balance|net)\b/i;
export const numericText = (v: string) => /^[\s$€£¥₹]?[-+(]?[\d,.]+[)%]?$/.test(v.trim());
/** A summary row (Total, Subtotal…) is shown apart from the records it adds up. */
export function isSummaryRow(r: number, cell: (r: number, c: number) => string, cols: number): boolean {
  const first = cell(r, 1).trim();
  if (SUMMARY_ROW.test(first)) return true;
  if (first) return false;
  const rest = Array.from({ length: cols - 1 }, (_, c) => cell(r, c + 2).trim()).filter(Boolean);
  return rest.length >= 2 && rest.every(numericText);
}

// ── formula assistant dictionary

export const FORMULAS: Record<string, { syntax: string; about: string; example: string }> = {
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

export function formulaHelp(text: string): { fn?: string; info?: { syntax: string; about: string; example: string }; names: string[] } | null {
  if (!/^\s*=/.test(text)) return null;
  const name = activeFormulaFunction(text);
  return { fn: name ?? undefined, info: name ? FORMULAS[name] : undefined, names: Object.keys(FORMULAS).slice(0, 8) };
}

export function similarSheetGroups(names: string[]): { index: number; name: string }[][] {
  const map = new Map<string, { index: number; name: string }[]>();
  names.forEach((name, index) => {
    const key = name.toLowerCase().replace(/[^a-z0-9]/g, "");
    map.set(key, [...(map.get(key) ?? []), { index, name }]);
  });
  return [...map.values()].filter((g) => g.length > 1);
}

// ── Color palette popover component

export function ColorPopover({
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

// ── mobile records & form views
