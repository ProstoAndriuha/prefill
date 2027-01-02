import type { JSONContent } from "@tiptap/core";
import { paragraph, CONTENT_WIDTH_PX } from "./document-import.primitives.ts";
import { attr, type XmlElement, named, children, allNamed } from "./document-import.xml.ts";
import { resolveThemeColor } from "./document-import.theme.ts";
import { type ListBlock } from "./document-import.text.ts";
import { parseTableProps, mergeTableProps, parseBorders } from "./document-import.style-properties.ts";
import type { WordContext, WordParser } from "./document-import.word-context.ts";

export function parseTable(context: WordContext, parser: WordParser, tbl: XmlElement, depth: number): ListBlock | null {
    const directTblPr = parseTableProps(named(tbl, "tblPr"), context.theme);
    const styleTblPr = directTblPr.tblStyle ? context.styleSheet.resolve(directTblPr.tblStyle).tblPr : {};
    const effTblPr = mergeTableProps(styleTblPr, directTblPr);

    // Determine borderStyle ("none" vs "default")
    const isGridStyle = (effTblPr.tblStyle ?? "").toLowerCase().includes("grid");
    const sides = effTblPr.borders;
    let borderStyle: "default" | "none" | undefined;
    if (sides) {
      const hasVisible = Object.values(sides).some((v) => typeof v === "string");
      borderStyle = hasVisible ? "default" : "none";
    } else if (!isGridStyle) {
      borderStyle = "none";
    }

    // Collect rows (unwrapping sdt/ins around tr)
    const trList: XmlElement[] = [];
    const collectTr = (parent: XmlElement) => {
      for (const c of children(parent)) {
        if (c.localName === "tr") trList.push(c);
        else if (["sdt", "smartTag", "ins", "customXml"].includes(c.localName)) collectTr(
          c.localName === "sdt" ? named(c, "sdtContent") ?? c : c,
        );
      }
    };
    collectTr(tbl);
    if (!trList.length) return null;

    // Determine grid column widths in px
    const tblGrid = named(tbl, "tblGrid");
    const gridColsTwips = tblGrid
      ? allNamed(tblGrid, "gridCol").map((g) => Number(attr(g, "w") ?? 0))
      : [];
    const tblWEl = named(named(tbl, "tblPr"), "tblW");
    const tblWType = attr(tblWEl, "type")?.toLowerCase();
    const tblWVal = Number(attr(tblWEl, "w") ?? 0);

    let gridPx: number[] = gridColsTwips.filter((v) => Number.isFinite(v) && v > 0).map((tw) => tw / 15);
    if (!gridPx.length) {
      // Fallback: derive from first row's tcW
      const firstCells = children(trList[0]).filter((c) => c.localName === "tc");
      const derived: number[] = [];
      for (const cell of firstCells) {
        const tcPr = named(cell, "tcPr");
        const span = Math.max(1, Number(attr(named(tcPr, "gridSpan"), "val") ?? 1));
        const tcW = named(tcPr, "tcW");
        const w = Number(attr(tcW, "w") ?? 0);
        const type = (attr(tcW, "type") ?? "dxa").toLowerCase();
        if (w > 0) {
          const totalCellPx = type === "pct" ? (w / 5000) * CONTENT_WIDTH_PX : w / 15;
          for (let k = 0; k < span; k++) derived.push(totalCellPx / span);
        } else {
          for (let k = 0; k < span; k++) derived.push(0);
        }
      }
      if (derived.some((v) => v > 0)) gridPx = derived;
    }

    if (gridPx.length) {
      const sum = gridPx.reduce((a, b) => a + b, 0);
      const isFullPct = tblWType === "pct" && tblWVal >= 4500;
      if (sum > 0 && (sum > CONTENT_WIDTH_PX || isFullPct)) {
        const scale = CONTENT_WIDTH_PX / sum;
        const scaled = gridPx.map((w) => Math.max(24, Math.round(w * scale)));
        const diff = CONTENT_WIDTH_PX - scaled.reduce((a, b) => a + b, 0);
        if (scaled.length) scaled[scaled.length - 1] = Math.max(24, scaled[scaled.length - 1] + diff);
        gridPx = scaled;
      } else {
        gridPx = gridPx.map((w) => (w > 0 ? Math.max(24, Math.round(w)) : 0));
      }
    }

    // Track vertical merges: column index -> { cellNode, span }
    const activeVMerge = new Map<number, { cell: Record<string, unknown>; attrs: Record<string, unknown> }>();
    const rows: JSONContent[] = [];

    for (const r of trList) {
      const trPr = named(r, "trPr");
      const isHeaderRow = !!named(trPr, "tblHeader");
      const rowCells: JSONContent[] = [];
      let colIdx = 0;

      const tcList: XmlElement[] = [];
      const collectTc = (parent: XmlElement) => {
        for (const c of children(parent)) {
          if (c.localName === "tc") tcList.push(c);
          else if (["sdt", "smartTag", "ins", "customXml"].includes(c.localName)) collectTc(
            c.localName === "sdt" ? named(c, "sdtContent") ?? c : c,
          );
        }
      };
      collectTc(r);

      for (const tc of tcList) {
        const tcPr = named(tc, "tcPr");
        const gridSpanRaw = Number(attr(named(tcPr, "gridSpan"), "val") ?? 1);
        const colspan = Number.isFinite(gridSpanRaw) && gridSpanRaw > 1 ? Math.round(gridSpanRaw) : 1;

        const vMergeEl = named(tcPr, "vMerge");
        const vMergeVal = vMergeEl ? (attr(vMergeEl, "val") ?? "continue").toLowerCase() : undefined;

        if (vMergeVal === "continue") {
          const origin = activeVMerge.get(colIdx);
          if (origin) {
            origin.attrs.rowspan = ((origin.attrs.rowspan as number) || 1) + 1;
          }
          colIdx += colspan;
          continue;
        }

        // Clear any stale vMerge entries covered by this non-continue cell
        for (let k = 0; k < colspan; k++) activeVMerge.delete(colIdx + k);

        const cellAttrs: Record<string, unknown> = {};
        if (colspan > 1) cellAttrs.colspan = colspan;

        // colwidth
        if (gridPx.length >= colIdx + colspan) {
          const widths = gridPx.slice(colIdx, colIdx + colspan);
          if (widths.every((w) => w > 0)) cellAttrs.colwidth = widths;
        } else {
          const tcW = named(tcPr, "tcW");
          const w = Number(attr(tcW, "w") ?? 0);
          const type = (attr(tcW, "type") ?? "dxa").toLowerCase();
          if (w > 0) {
            const totalPx = Math.max(24, Math.round(type === "pct" ? (w / 5000) * CONTENT_WIDTH_PX : w / 15));
            const each = Math.round(totalPx / colspan);
            cellAttrs.colwidth = Array.from({ length: colspan }, () => each);
          }
        }

        // Shading
        const shd = named(tcPr, "shd");
        if (shd) {
          const bg = resolveThemeColor(
            context.theme,
            attr(shd, "fill"),
            attr(shd, "themeFill"),
            attr(shd, "themeFillTint"),
            attr(shd, "themeFillShade"),
          );
          if (bg) cellAttrs.backgroundColor = bg;
        }

        // Vertical align
        const vAlign = attr(named(tcPr, "vAlign"), "val")?.toLowerCase();
        if (vAlign === "top") cellAttrs.verticalAlign = "top";
        else if (vAlign === "center") cellAttrs.verticalAlign = "middle";
        else if (vAlign === "bottom") cellAttrs.verticalAlign = "bottom";

        // Borders
        const tcBorders = parseBorders(named(tcPr, "tcBorders"), context.theme);
        if (tcBorders) {
          if (typeof tcBorders.top === "string") cellAttrs.borderTop = tcBorders.top;
          if (typeof tcBorders.right === "string") cellAttrs.borderRight = tcBorders.right;
          if (typeof tcBorders.bottom === "string") cellAttrs.borderBottom = tcBorders.bottom;
          if (typeof tcBorders.left === "string") cellAttrs.borderLeft = tcBorders.left;
        }

        const content = parser.blocks(tc, depth + 1);
        const cellNode: JSONContent = {
          type: isHeaderRow ? "tableHeader" : "tableCell",
          ...(Object.keys(cellAttrs).length ? { attrs: cellAttrs } : {}),
          content: content.length ? content : [paragraph()],
        };

        if (vMergeVal === "restart") {
          for (let k = 0; k < colspan; k++) {
            activeVMerge.set(colIdx + k, { cell: cellNode, attrs: cellAttrs });
          }
        }

        rowCells.push(cellNode);
        colIdx += colspan;
      }

      if (rowCells.length) rows.push({ type: "tableRow", content: rowCells });
    }

    if (!rows.length) return null;
    return {
      node: {
        type: "table",
        ...(borderStyle ? { attrs: { borderStyle } } : {}),
        content: rows,
      },
    };
  }
