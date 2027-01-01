import { palette } from "./sheet-canvas";
import { Model, type CellStyle } from "@ironcalc/wasm-xlsx";
import { selectionCsv } from "./grid";
import { download } from "./storage";
import { selectionPng } from "./selection-png";
export const NUMBER_FORMATS = [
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

export const FMT = {
  general: "general",
  number: "#,##0.00",
  time: "hh:mm:ss",
  date: "yyyy-mm-dd",
  currency: '"$"#,##0.00',
  percent: "0.00%",
  scientific: "0.00E+00",
};

export const FONT_FAMILIES = [
  "Arial",
  "Helvetica",
  "Georgia",
  "Verdana",
  "Trebuchet MS",
  "Times New Roman",
  "Courier New",
] as const;

// Google-Sheets-style 10×8 color palette
export const COLOR_PALETTE = [
  "#000000", "#434343", "#666666", "#999999", "#b7b7b7", "#cccccc", "#d9d9d9", "#efefef", "#f3f3f3", "#ffffff",
  "#980000", "#ff0000", "#ff9900", "#ffff00", "#00ff00", "#00ffff", "#4a86e8", "#0000ff", "#9900ff", "#ff00ff",
  "#e6b8af", "#f4cccc", "#fce5cd", "#fff2cc", "#d9ead3", "#d0e0e3", "#c9daf8", "#cfe2f3", "#d9d2e9", "#ead1dc",
  "#dd7e6b", "#ea9999", "#f9cb9c", "#ffe599", "#b6d7a8", "#a2c4c9", "#a4c2f4", "#9fc5e8", "#b4a7d6", "#d5a6bd",
  "#cc4125", "#e06666", "#f6b26b", "#ffd966", "#93c47d", "#76a5af", "#6d9eeb", "#6fa8dc", "#8e7cc3", "#c27ba0",
  "#a61c00", "#cc0000", "#e69138", "#f1c232", "#6aa84f", "#45818e", "#3c78d8", "#3d85c6", "#674ea7", "#a64d79",
  "#85200c", "#990000", "#b45f06", "#bf9000", "#38761d", "#134f5c", "#1155cc", "#0b5394", "#351c75", "#741b47",
  "#5b0f00", "#660000", "#783f04", "#7f6000", "#274e13", "#0c343d", "#1c4587", "#073763", "#20124d", "#4c1130",
];

export function area(model: Model) {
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

export async function downloadSelection(book: Model, format: "selection-csv" | "png", fail: (message: string) => void) {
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

export const IS_MAC = typeof navigator !== "undefined" && /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent);
export const MOD_KEY = IS_MAC ? "⌘" : "Ctrl+";
export const SHIFT_MOD_KEY = IS_MAC ? "⇧⌘" : "Ctrl+Shift+";

export const QUICK_FUNCTIONS = [
  { name: "SUM", hint: "Add numbers", aggregate: true },
  { name: "AVERAGE", hint: "Mean value", aggregate: true },
  { name: "COUNT", hint: "Count numbers", aggregate: true },
  { name: "MAX", hint: "Largest value", aggregate: true },
  { name: "MIN", hint: "Smallest value", aggregate: true },
  { name: "IF", hint: "Conditional", aggregate: false },
  { name: "VLOOKUP", hint: "Vertical lookup", aggregate: false },
  { name: "XLOOKUP", hint: "Modern lookup", aggregate: false },
] as const;

export function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function resolveColorSafe(model: Model, color: CellStyle["font"]["color"]): string {
  if (!color) return "";
  try {
    return model.resolveColor(color) || (typeof color === "string" ? color : "");
  } catch {
    return typeof color === "string" ? color : "";
  }
}

export function resolveFillColor(model: Model, fill: CellStyle["fill"] | undefined): string {
  if (!fill) return "";
  const raw = fill as {
    color?: CellStyle["font"]["color"];
    bg_color?: CellStyle["font"]["color"];
    fg_color?: CellStyle["font"]["color"];
  };
  return resolveColorSafe(model, raw.color ?? raw.bg_color ?? raw.fg_color);
}
