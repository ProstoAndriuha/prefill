import { BorderStyle, BorderType, type Area, type Model } from "@ironcalc/wasm-xlsx";
import { col } from "./grid.ts";


import { getTableTheme, type TableOptions } from "./sheet-table-theme.ts";
import { autoFitColumns } from "./sheet-column-widths.ts";
function makeArea(sheet: number, top: number, left: number, bottom: number, right: number): Area {
  return {
    sheet,
    row: top,
    column: left,
    width: Math.max(1, right - left + 1),
    height: Math.max(1, bottom - top + 1),
  };
}

/**
 * Apply Google-Sheets-style alternating row colors (and optional header styling) to a range.
 */
export function applyAlternatingColors(
  model: Model,
  sheet: number,
  top: number,
  left: number,
  bottom: number,
  right: number,
  themeId: string,
  hasHeader: boolean,
): void {
  const theme = getTableTheme(themeId);
  const dataStart = hasHeader ? top + 1 : top;

  if (hasHeader) {
    const headerArea = makeArea(sheet, top, left, top, right);
    model.updateRangeStyle(headerArea, "fill.color", theme.headerBg);
    model.updateRangeStyle(headerArea, "font.color", theme.headerText);
    model.updateRangeStyle(headerArea, "font.b", "true");
  }

  for (let r = dataStart; r <= bottom; r++) {
    const isStripe = (r - dataStart) % 2 === 1;
    const rowArea = makeArea(sheet, r, left, r, right);
    model.updateRangeStyle(rowArea, "fill.color", isStripe ? theme.stripeBg : theme.bodyBg);
  }
}

/**
 * Style a range as a structured table with header, banded rows, borders, and optional Total row.
 * Returns the final bounding range of the table (including an appended Total row if requested).
 */
export function formatRangeAsTable(
  model: Model,
  sheet: number,
  top: number,
  left: number,
  bottom: number,
  right: number,
  options: TableOptions,
): { top: number; left: number; bottom: number; right: number } {
  const theme = getTableTheme(options.themeId);
  let finalBottom = bottom;

  model.pauseEvaluation();
  try {
    // 1. Optional Total row appended below the data rows (unless last row is already a Total row)
    if (options.totalRow && finalBottom < 1048576) {
      const firstCellText = model.getFormattedCellValue(sheet, finalBottom, left).trim().toLowerCase();
      const alreadyHasTotal = firstCellText === "total" || firstCellText === "totals" || firstCellText === "grand total";
      const totalRowIndex = alreadyHasTotal ? finalBottom : finalBottom + 1;
      const dataFirst = options.hasHeader ? top + 1 : top;
      const dataLast = alreadyHasTotal ? finalBottom - 1 : finalBottom;

      if (!alreadyHasTotal) {
        model.setUserInput(sheet, totalRowIndex, left, "Total");
        if (dataLast >= dataFirst) {
          for (let c = left + 1; c <= right; c++) {
            let hasNumber = false;
            for (let r = dataFirst; r <= dataLast; r++) {
              if (model.getCellType(sheet, r, c) === 1) {
                hasNumber = true;
                break;
              }
            }
            if (hasNumber) {
              const colLetter = col(c - 1);
              model.setUserInput(sheet, totalRowIndex, c, `=SUM(${colLetter}${dataFirst}:${colLetter}${dataLast})`);
            }
          }
        }
        finalBottom = totalRowIndex;
      }
    }

    const fullArea = makeArea(sheet, top, left, finalBottom, right);
    const bodyBottom = options.totalRow ? Math.max(top, finalBottom - 1) : finalBottom;

    // 2. Header row styling
    if (options.hasHeader) {
      const headerArea = makeArea(sheet, top, left, top, right);
      model.updateRangeStyle(headerArea, "fill.color", theme.headerBg);
      model.updateRangeStyle(headerArea, "font.color", theme.headerText);
      model.updateRangeStyle(headerArea, "font.b", "true");
      model.updateRangeStyle(headerArea, "alignment.vertical", "center");
    }

    // 3. Body rows (banded or uniform)
    const dataStart = options.hasHeader ? top + 1 : top;
    for (let r = dataStart; r <= bodyBottom; r++) {
      const rowArea = makeArea(sheet, r, left, r, right);
      if (options.bandedRows) {
        const isStripe = (r - dataStart) % 2 === 1;
        model.updateRangeStyle(rowArea, "fill.color", isStripe ? theme.stripeBg : theme.bodyBg);
      } else {
        model.updateRangeStyle(rowArea, "fill.color", theme.bodyBg);
      }
    }

    // 4. Total row styling
    if (options.totalRow && finalBottom > top) {
      const totalArea = makeArea(sheet, finalBottom, left, finalBottom, right);
      model.updateRangeStyle(totalArea, "fill.color", theme.totalBg);
      model.updateRangeStyle(totalArea, "font.b", "true");
      model.setAreaWithBorder(totalArea, {
        type: BorderType.Top,
        item: { style: BorderStyle.Medium, color: theme.headerBg },
      });
    }

    // 5. Crisp table borders (inner light grid + outer frame)
    model.setAreaWithBorder(fullArea, {
      type: BorderType.Inner,
      item: { style: BorderStyle.Thin, color: theme.borderColor },
    });
    model.setAreaWithBorder(fullArea, {
      type: BorderType.Outer,
      item: { style: BorderStyle.Thin, color: theme.headerBg },
    });

    if (options.hasHeader) {
      const headerArea = makeArea(sheet, top, left, top, right);
      model.setAreaWithBorder(headerArea, {
        type: BorderType.Bottom,
        item: { style: BorderStyle.Medium, color: theme.headerBg },
      });
    }

    if (options.autoFit !== false) {
      autoFitColumns(model, sheet, left, right, top, finalBottom);
    }
  } finally {
    model.resumeEvaluation();
  }
  model.evaluate();

  model.setSelectedCell(top, left);
  model.setSelectedRange(top, left, finalBottom, right);
  return { top, left, bottom: finalBottom, right };
}

/**
 * Resolve the target range for "Convert to Table":
 * uses the active multi-cell selection, or auto-detects the contiguous data region around the cursor.
 */
