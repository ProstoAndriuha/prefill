import { BorderType } from "@ironcalc/wasm-xlsx";
import { col, selectionSummary } from "./grid";
import { readSelection } from "./viz";
import { area, QUICK_FUNCTIONS, resolveColorSafe, resolveFillColor } from "./sheet-format";
import { styleOf, formulaHelp, similarSheetGroups } from "./sheet-ui";
import type { SheetFormattingInput } from "./sheet-context";

export function useSheetFormatting(ctx: SheetFormattingInput) {
  const { model, fail, setMenu, setPopover, borderStyle, borderColor, setAssist, modelRef, repaint, focusSheet, flash, commit } = ctx;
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
  return { sel, st, font, fill, alignment, numFmt, fontColorHex, fillColorHex, activeHAlign, activeVAlign, sheetIndex, sheetNames, similar, gridLines, frozenRows, frozenCols, canUndo, canRedo, selCols, selRows, summary, stats, selectionHint, fmtNum, applyStyle, applyBorder, insertQuickFunction, applyMerge, doUndo, doRedo, clearFormatting, clearContents };
}
