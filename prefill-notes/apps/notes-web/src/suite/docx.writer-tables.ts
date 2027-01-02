import { type Node, cssBorderToWord } from "./docx.format.ts";
import type { WriterContext, WordWriter } from "./docx.writer-context.ts";

export function renderTable(_context: WriterContext, parser: WordWriter, node: Node, ctx: { quote?: number; listLevel?: number }): string {
    const rows = (node.content ?? []) as Node[];
    if (!rows.length) return "";
    const borderNone = node.attrs?.borderStyle === "none";

    // Infer column widths (in twips) from first row that has colwidth arrays.
    let gridTwips: number[] = [];
    for (const row of rows) {
      const cells = (row.content ?? []) as Node[];
      const candidate: number[] = [];
      let allHave = cells.length > 0;
      for (const cell of cells) {
        const cw = cell.attrs?.colwidth;
        const span = Math.max(1, Number(cell.attrs?.colspan) || 1);
        if (Array.isArray(cw) && cw.length >= span && cw.every((v) => typeof v === "number" && v > 0)) {
          for (let k = 0; k < span; k++) candidate.push(Math.round(cw[k] * 15));
        } else {
          allHave = false;
          break;
        }
      }
      if (allHave && candidate.length) { gridTwips = candidate; break; }
    }

    let xml = "<w:tbl>";
    const bordersXml = borderNone
      ? ["top", "left", "bottom", "right", "insideH", "insideV"].map((side) => `<w:${side} w:val="none"/>`).join("")
      : ["top", "left", "bottom", "right", "insideH", "insideV"]
        .map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>`)
        .join("");
    const tblWXml = gridTwips.length
      ? `<w:tblW w:w="${gridTwips.reduce((a, b) => a + b, 0)}" w:type="dxa"/>`
      : '<w:tblW w:w="5000" w:type="pct"/>';
    xml += `<w:tblPr>${tblWXml}<w:tblBorders>${bordersXml}</w:tblBorders></w:tblPr>`;
    if (gridTwips.length) {
      xml += `<w:tblGrid>${gridTwips.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>`;
    }

    // Track remaining rowspan counts for active merged columns so we emit <w:vMerge/> continuation cells.
    const activeV = new Map<number, { remaining: number; colspan: number; widthTwips?: number }>();

    for (const row of rows) {
      const cells = (row.content ?? []) as Node[];
      const isHeaderRow = cells.length > 0 && cells.every((c) => c.type === "tableHeader");
      xml += "<w:tr>";
      if (isHeaderRow) xml += "<w:trPr><w:tblHeader/></w:trPr>";

      let colIdx = 0;
      const emitContinuations = () => {
        while (activeV.has(colIdx)) {
          const entry = activeV.get(colIdx)!;
          const tcPrParts: string[] = [];
          if (entry.widthTwips) tcPrParts.push(`<w:tcW w:w="${entry.widthTwips}" w:type="dxa"/>`);
          if (entry.colspan > 1) tcPrParts.push(`<w:gridSpan w:val="${entry.colspan}"/>`);
          tcPrParts.push("<w:vMerge/>");
          xml += `<w:tc><w:tcPr>${tcPrParts.join("")}</w:tcPr><w:p/></w:tc>`;
          entry.remaining -= 1;
          if (entry.remaining <= 0) activeV.delete(colIdx);
          colIdx += entry.colspan;
        }
      };

      for (const cell of cells) {
        emitContinuations();
        const header = cell.type === "tableHeader";
        const ca = cell.attrs ?? {};
        const colspan = Math.max(1, Number(ca.colspan) || 1);
        const rowspan = Math.max(1, Number(ca.rowspan) || 1);
        const tcPr: string[] = [];

        let cellWidthTwips: number | undefined;
        if (Array.isArray(ca.colwidth) && ca.colwidth.length >= colspan && ca.colwidth.every((v) => typeof v === "number" && v > 0)) {
          cellWidthTwips = Math.round(ca.colwidth.slice(0, colspan).reduce((a, b) => a + b, 0) * 15);
        } else if (gridTwips.length >= colIdx + colspan) {
          cellWidthTwips = gridTwips.slice(colIdx, colIdx + colspan).reduce((a, b) => a + b, 0);
        }
        if (cellWidthTwips) tcPr.push(`<w:tcW w:w="${cellWidthTwips}" w:type="dxa"/>`);
        if (colspan > 1) tcPr.push(`<w:gridSpan w:val="${colspan}"/>`);
        if (rowspan > 1) {
          tcPr.push('<w:vMerge w:val="restart"/>');
          activeV.set(colIdx, { remaining: rowspan - 1, colspan, widthTwips: cellWidthTwips });
        }

        const tcBorderParts = [
          cssBorderToWord("top", ca.borderTop),
          cssBorderToWord("left", ca.borderLeft),
          cssBorderToWord("bottom", ca.borderBottom),
          cssBorderToWord("right", ca.borderRight),
        ].filter((v): v is string => !!v);
        if (tcBorderParts.length) tcPr.push(`<w:tcBorders>${tcBorderParts.join("")}</w:tcBorders>`);

        const cellBg = typeof ca.backgroundColor === "string" && /^#[0-9a-f]{6}$/i.test(ca.backgroundColor)
          ? ca.backgroundColor.slice(1)
          : header
            ? "F2F2F2"
            : undefined;
        if (cellBg) tcPr.push(`<w:shd w:val="clear" w:color="auto" w:fill="${cellBg}"/>`);

        if (ca.verticalAlign === "top") tcPr.push('<w:vAlign w:val="top"/>');
        else if (ca.verticalAlign === "middle") tcPr.push('<w:vAlign w:val="center"/>');
        else if (ca.verticalAlign === "bottom") tcPr.push('<w:vAlign w:val="bottom"/>');

        xml += "<w:tc>";
        if (tcPr.length) xml += `<w:tcPr>${tcPr.join("")}</w:tcPr>`;
        const cellChildren = (cell.content ?? []) as Node[];
        const cellXml = parser.blocks(cellChildren, { ...ctx, tabPosTwips: cellWidthTwips ? Math.max(720, cellWidthTwips - 216) : undefined });
        xml += cellXml || parser.paragraph([]);
        xml += "</w:tc>";
        colIdx += colspan;
      }
      emitContinuations();
      xml += "</w:tr>";
    }
    xml += "</w:tbl>";
    // Word needs a paragraph after a table before the next block or section end.
    xml += parser.paragraph([]);
    return xml;
  }
