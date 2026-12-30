import type { JSONContent } from "@tiptap/react";
import { zipWriter } from "../download.ts";
import type { PageSetup } from "./document-import.ts";

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const attr = (s: string) => esc(s).replace(/"/g, "&quot;");

type Mark = { type?: string; attrs?: Record<string, unknown> };
type Node = JSONContent & { marks?: Mark[] };

const PAPER_SIZES: Record<PageSetup["paper"], { w: number; h: number }> = {
  letter: { w: 12240, h: 15840 },
  a4: { w: 11906, h: 16838 },
  legal: { w: 12240, h: 20160 },
};

const WORD_HIGHLIGHT_BY_HEX: Record<string, string> = {
  ffff00: "yellow",
  "00ff00": "green",
  "00ffff": "cyan",
  ff00ff: "magenta",
  "0000ff": "blue",
  ff0000: "red",
  "000080": "darkBlue",
  "008080": "darkCyan",
  "008000": "darkGreen",
  "800080": "darkMagenta",
  "800000": "darkRed",
  "808000": "darkYellow",
  "808080": "darkGray",
  c0c0c0: "lightGray",
  "000000": "black",
  ffffff: "white",
};

const EXT_CONTENT_TYPE: Record<string, string> = {
  png: "image/png",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

function parsePt(raw: unknown): number | undefined {
  if (typeof raw !== "string") return undefined;
  const m = /^(-?\d+(?:\.\d+)?)pt$/i.exec(raw.trim());
  if (!m) return undefined;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : undefined;
}

const ptToTwips = (pt: number) => Math.round(pt * 20);

function cssBorderToWord(side: string, raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed === "none") return `<w:${side} w:val="none"/>`;
  const m = /^(\d+(?:\.\d+)?)(px|pt)\s+(solid|dashed|dotted|double)\s+#([0-9a-f]{6})$/i.exec(trimmed);
  if (!m) return undefined;
  const widthVal = Number(m[1]);
  const pt = m[2].toLowerCase() === "px" ? widthVal * 0.75 : widthVal;
  const sz = Math.max(2, Math.round(pt * 8));
  const style = m[3].toLowerCase() === "double" ? "double" : m[3].toLowerCase() === "dashed" ? "dashed" : m[3].toLowerCase() === "dotted" ? "dotted" : "single";
  return `<w:${side} w:val="${style}" w:sz="${sz}" w:space="2" w:color="${m[4]}"/>`;
}

function textRuns(text: string, marks: Mark[] = []): { xml: string; link?: string } {
  const href = marks.find((m) => m.type === "link")?.attrs?.href;
  const link = typeof href === "string" && /^(https?:|mailto:)/i.test(href) ? href : undefined;
  const format = marks.find((m) => m.type === "docTextFormat")?.attrs;
  // Emit <w:rPr> children in OOXML schema order for strict Word compatibility.
  const props: string[] = [];
  if (marks.some((m) => m.type === "code")) props.push('<w:rStyle w:val="Code"/>');
  if (typeof format?.fontFamily === "string" && format.fontFamily.trim()) {
    const f = attr(format.fontFamily.replace(/["']/g, "").trim());
    props.push(`<w:rFonts w:ascii="${f}" w:hAnsi="${f}" w:cs="${f}"/>`);
  }
  if (marks.some((m) => m.type === "bold")) props.push("<w:b/>");
  if (marks.some((m) => m.type === "italic")) props.push("<w:i/>");
  if (format?.textTransform === "uppercase") props.push("<w:caps/>");
  else if (format?.textTransform === "small-caps") props.push("<w:smallCaps/>");
  if (marks.some((m) => m.type === "strike")) props.push("<w:strike/>");
  if (typeof format?.color === "string" && /^#[0-9a-f]{6}$/i.test(format.color)) {
    props.push(`<w:color w:val="${format.color.slice(1)}"/>`);
  }
  const sizePt = parsePt(format?.fontSize);
  if (sizePt !== undefined && sizePt >= 6 && sizePt <= 96) {
    const halfPts = Math.round(sizePt * 2);
    props.push(`<w:sz w:val="${halfPts}"/><w:szCs w:val="${halfPts}"/>`);
  }
  const bg = typeof format?.backgroundColor === "string" && /^#[0-9a-f]{6}$/i.test(format.backgroundColor)
    ? format.backgroundColor.slice(1).toLowerCase()
    : undefined;
  const hlName = bg ? WORD_HIGHLIGHT_BY_HEX[bg] : undefined;
  if (hlName) props.push(`<w:highlight w:val="${hlName}"/>`);
  if (marks.some((m) => m.type === "underline")) props.push('<w:u w:val="single"/>');
  if (marks.some((m) => m.type === "superscript")) props.push('<w:vertAlign w:val="superscript"/>');
  else if (marks.some((m) => m.type === "subscript")) props.push('<w:vertAlign w:val="subscript"/>');
  if (bg && !hlName) props.push(`<w:shd w:val="clear" w:color="auto" w:fill="${bg}"/>`);

  const rPr = props.length ? `<w:rPr>${props.join("")}</w:rPr>` : "";
  const body = text
    .split("\n")
    .map((line, i) => (i ? "<w:br/>" : "") + `<w:t xml:space="preserve">${esc(line)}</w:t>`)
    .join("");
  return { xml: `<w:r>${rPr}${body}</w:r>`, link };
}

function decodeDataUri(src: string): { data: Uint8Array; ext: string } | null {
  const m = /^data:image\/(png|jpeg|jpg|gif|webp);base64,([A-Za-z0-9+/=\s]+)$/i.exec(src);
  if (!m) return null;
  const ext = m[1].toLowerCase() === "jpg" ? "jpeg" : m[1].toLowerCase();
  try {
    const binary = atob(m[2].replace(/\s+/g, ""));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return { data: bytes, ext };
  } catch {
    return null;
  }
}

function imageDimensions(bytes: Uint8Array, ext: string): { width: number; height: number } | null {
  if (ext === "png" && bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50) {
    const width = ((bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19]) >>> 0;
    const height = ((bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23]) >>> 0;
    if (width > 0 && height > 0) return { width, height };
  }
  if (ext === "gif" && bytes.length >= 10 && bytes[0] === 0x47 && bytes[1] === 0x49) {
    const width = bytes[6] | (bytes[7] << 8);
    const height = bytes[8] | (bytes[9] << 8);
    if (width > 0 && height > 0) return { width, height };
  }
  if ((ext === "jpeg" || ext === "jpg") && bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) { i++; continue; }
      const marker = bytes[i + 1];
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        const height = (bytes[i + 5] << 8) | bytes[i + 6];
        const width = (bytes[i + 7] << 8) | bytes[i + 8];
        if (width > 0 && height > 0) return { width, height };
        break;
      }
      const segLen = (bytes[i + 2] << 8) | bytes[i + 3];
      if (segLen < 2) break;
      i += 2 + segLen;
    }
  }
  return null;
}

type Preview = { png: Uint8Array; width: number; height: number };
export type DocxEmbed =
  | { type: "attachment"; name: string; image?: Preview }
  | { type: "sheetEmbed"; name: string; rows?: string[][] };

type MediaEntry = { id: string; path: string; bytes: Uint8Array; ext: string };

function buildDocument(
  title: string,
  root: JSONContent,
  embeds: ReadonlyMap<string, DocxEmbed>,
  pageSetup?: PageSetup,
) {
  const effectiveSetup: PageSetup = pageSetup ?? {
    paper: "letter",
    orientation: "portrait",
    marginTop: 1,
    marginRight: 1,
    marginBottom: 1,
    marginLeft: 1,
  };
  const paperDim = PAPER_SIZES[effectiveSetup.paper] ?? PAPER_SIZES.letter;
  const pgW = effectiveSetup.orientation === "landscape" ? paperDim.h : paperDim.w;
  const pgH = effectiveSetup.orientation === "landscape" ? paperDim.w : paperDim.h;
  const marTop = Math.round(effectiveSetup.marginTop * 1440);
  const marRight = Math.round(effectiveSetup.marginRight * 1440);
  const marBottom = Math.round(effectiveSetup.marginBottom * 1440);
  const marLeft = Math.round(effectiveSetup.marginLeft * 1440);
  const contentWidthTwips = Math.max(1440, pgW - marLeft - marRight);

  const mediaByKey = new Map<Preview | string, MediaEntry>();
  const mediaList: MediaEntry[] = [];
  const usedExtensions = new Set<string>();
  let drawingId = 0;
  const links: { id: string; href: string }[] = [];
  let nextId = 3; // rId1 = styles.xml, rId2 = numbering.xml
  const relFor = (href: string) => {
    const found = links.find((l) => l.href === href);
    if (found) return found.id;
    const id = `rId${nextId++}`;
    links.push({ id, href });
    return id;
  };

  function registerMedia(key: Preview | string, bytes: Uint8Array, ext: string): MediaEntry {
    const found = mediaByKey.get(key);
    if (found) return found;
    const entry: MediaEntry = {
      id: `rId${nextId++}`,
      path: `media/image${mediaList.length + 1}.${ext}`,
      bytes,
      ext,
    };
    mediaByKey.set(key, entry);
    mediaList.push(entry);
    usedExtensions.add(ext);
    return entry;
  }

  function pictureXml(part: MediaEntry, widthPx: number, heightPx: number, name: string, align?: string): string {
    const size = `cx="${Math.round(widthPx * 9525)}" cy="${Math.round(heightPx * 9525)}"`;
    const id = ++drawingId;
    const pPr = align && ["left", "center", "right"].includes(align) ? `<w:pPr><w:jc w:val="${align}"/></w:pPr>` : "";
    return (
      `<w:p>${pPr}<w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ` +
      'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
      `<wp:extent ${size}/><wp:docPr id="${id}" name="Preview ${id}" descr="${attr(name)}"/>` +
      '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>' +
      `<pic:nvPicPr><pic:cNvPr id="${id}" name="${attr(name)}"/><pic:cNvPicPr/></pic:nvPicPr>` +
      `<pic:blipFill><a:blip r:embed="${part.id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
      `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${size}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
      "</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>"
    );
  }

  function picture(image: Preview, name: string): string {
    const part = registerMedia(image, image.png, "png");
    const scale = Math.min(1, 560 / image.width, 760 / image.height);
    return pictureXml(part, image.width * scale, image.height * scale, name);
  }

  function inline(nodes: Node[] = []): string {
    return nodes
      .map((node) => {
        if (node.type === "text") {
          const run = textRuns(node.text ?? "", node.marks ?? []);
          if (run.link) return `<w:hyperlink r:id="${relFor(run.link)}" w:history="1">${run.xml}</w:hyperlink>`;
          return run.xml;
        }
        if (node.type === "tabStop") return "<w:r><w:tab/></w:r>";
        if (node.type === "hardBreak") return "<w:br/>";
        if (node.type === "code") return inline([{ ...node, type: "text", marks: [...(node.marks ?? []), { type: "code" }] }]);
        if (node.content?.length) return inline(node.content as Node[]);
        return "";
      })
      .join("");
  }

  type ParaOpts = {
    style?: string;
    numId?: number;
    level?: number;
    align?: string;
    border?: boolean;
    attrs?: Record<string, unknown>;
    tabPosTwips?: number;
    prefix?: string;
  };
  function paragraph(content: Node[] = [], opts: ParaOpts = {}): string {
    const a = opts.attrs ?? {};
    const pPr: string[] = [];
    if (opts.style) pPr.push(`<w:pStyle w:val="${opts.style}"/>`);
    if (opts.numId) {
      pPr.push(`<w:numPr><w:ilvl w:val="${opts.level ?? 0}"/><w:numId w:val="${opts.numId}"/></w:numPr>`);
    }
    const bTop = cssBorderToWord("top", a.borderTop);
    const bBottom = cssBorderToWord("bottom", a.borderBottom) ??
      (opts.border ? '<w:bottom w:val="single" w:sz="6" w:space="1" w:color="999999"/>' : undefined);
    if (bTop || bBottom) pPr.push(`<w:pBdr>${bTop ?? ""}${bBottom ?? ""}</w:pBdr>`);
    if (typeof a.backgroundColor === "string" && /^#[0-9a-f]{6}$/i.test(a.backgroundColor)) {
      pPr.push(`<w:shd w:val="clear" w:color="auto" w:fill="${a.backgroundColor.slice(1)}"/>`);
    }
    const hasRightTab = a.tabSplit === true || content.some((n) => n.type === "tabStop" && n.attrs?.align === "right");
    if (hasRightTab) {
      pPr.push(`<w:tabs><w:tab w:val="right" w:pos="${opts.tabPosTwips ?? contentWidthTwips}"/></w:tabs>`);
    }
    const spacingParts: string[] = [];
    const sb = parsePt(a.spaceBefore);
    if (sb !== undefined && sb >= 0) spacingParts.push(`w:before="${ptToTwips(sb)}"`);
    const sa = parsePt(a.spaceAfter);
    if (sa !== undefined && sa >= 0) spacingParts.push(`w:after="${ptToTwips(sa)}"`);
    if (typeof a.lineHeight === "string" && a.lineHeight.trim()) {
      const lhPt = parsePt(a.lineHeight);
      if (lhPt !== undefined && lhPt > 0) {
        spacingParts.push(`w:line="${ptToTwips(lhPt)}"`, 'w:lineRule="exact"');
      } else if (/^\d+(?:\.\d+)?$/.test(a.lineHeight.trim())) {
        spacingParts.push(`w:line="${Math.round(Number(a.lineHeight.trim()) * 240)}"`, 'w:lineRule="auto"');
      }
    }
    if (spacingParts.length) pPr.push(`<w:spacing ${spacingParts.join(" ")}/>`);

    const indParts: string[] = [];
    const indL = parsePt(a.indentLeft);
    if (indL !== undefined) indParts.push(`w:left="${ptToTwips(indL)}"`);
    const indR = parsePt(a.indentRight);
    if (indR !== undefined) indParts.push(`w:right="${ptToTwips(indR)}"`);
    const first = parsePt(a.firstLineIndent);
    if (first !== undefined) {
      if (first < 0) indParts.push(`w:hanging="${ptToTwips(-first)}"`);
      else indParts.push(`w:firstLine="${ptToTwips(first)}"`);
    }
    if (indParts.length) pPr.push(`<w:ind ${indParts.join(" ")}/>`);

    if (opts.align && ["left", "center", "right", "justify"].includes(opts.align)) {
      pPr.push(`<w:jc w:val="${opts.align}"/>`);
    }

    const prefixXml = opts.prefix ? `<w:r><w:t xml:space="preserve">${esc(opts.prefix)}</w:t></w:r>` : "";
    return `<w:p>${pPr.length ? `<w:pPr>${pPr.join("")}</w:pPr>` : ""}${prefixXml}${inline(content)}</w:p>`;
  }

  function plainText(node: Node): string {
    if (node.type === "text") return node.text ?? "";
    return (node.content ?? []).map((c) => plainText(c as Node)).join("");
  }

  function renderTable(node: Node, ctx: { quote?: number; listLevel?: number }): string {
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
        const cellXml = blocks(cellChildren, { ...ctx, tabPosTwips: cellWidthTwips ? Math.max(720, cellWidthTwips - 216) : undefined });
        xml += cellXml || paragraph([]);
        xml += "</w:tc>";
        colIdx += colspan;
      }
      emitContinuations();
      xml += "</w:tr>";
    }
    xml += "</w:tbl>";
    // Word needs a paragraph after a table before the next block or section end.
    xml += paragraph([]);
    return xml;
  }

  function blocks(
    nodes: Node[] = [],
    ctx: { quote?: number; listLevel?: number; tabPosTwips?: number } = {},
  ): string {
    let out = "";
    for (const node of nodes) {
      const children = (node.content ?? []) as Node[];
      switch (node.type) {
        case "attachment":
        case "sheetEmbed": {
          const embed = embeds.get(node.attrs?.id);
          if (!embed || embed.type !== node.type) {
            out += paragraph([{ type: "text", text: node.type === "attachment" ? "Attachment unavailable" : "Spreadsheet unavailable" }]);
          } else if (embed.type === "attachment") {
            const text = `Attachment: ${embed.name} (${embed.image ? "image preview" : "file not included"})`;
            out += paragraph([{ type: "text", text }]);
            if (embed.image) out += picture(embed.image, embed.name);
          } else {
            const text = `Spreadsheet: ${embed.name} (${embed.rows?.length ? "static excerpt" : "preview unavailable"})`;
            out += paragraph([{ type: "text", text }]);
            if (embed.rows?.length) {
              const content = embed.rows.map((row) => ({
                type: "tableRow",
                content: row.map((text) => ({
                  type: "tableCell",
                  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
                })),
              }));
              out += blocks([{ type: "table", content }], ctx);
            }
          }
          break;
        }
        case "docImage": {
          const src = typeof node.attrs?.src === "string" ? node.attrs.src : "";
          const decoded = src ? decodeDataUri(src) : null;
          if (!decoded) break;
          const part = registerMedia(src, decoded.data, decoded.ext);
          const dims = imageDimensions(decoded.data, decoded.ext);
          const rawWidth = typeof node.attrs?.width === "number" && node.attrs.width > 0 ? node.attrs.width : dims?.width ?? 480;
          const widthPx = Math.max(24, Math.min(720, rawWidth));
          const heightPx = dims ? Math.max(24, Math.round(widthPx * (dims.height / dims.width))) : Math.round(widthPx * 0.6);
          const alt = typeof node.attrs?.alt === "string" && node.attrs.alt ? node.attrs.alt : "Image";
          const align = typeof node.attrs?.align === "string" ? node.attrs.align : undefined;
          out += pictureXml(part, widthPx, heightPx, alt, align);
          break;
        }
        case "pageBreak":
          out += '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
          break;
        case "paragraph":
          out += paragraph(children, {
            style: ctx.quote ? "Quote" : undefined,
            align: typeof node.attrs?.textAlign === "string" ? node.attrs.textAlign : undefined,
            attrs: node.attrs,
            tabPosTwips: ctx.tabPosTwips,
          });
          break;
        case "heading": {
          const level = Math.min(6, Math.max(1, Number(node.attrs?.level) || 1));
          out += paragraph(children, {
            style: `Heading${level}`,
            align: typeof node.attrs?.textAlign === "string" ? node.attrs.textAlign : undefined,
            attrs: node.attrs,
            tabPosTwips: ctx.tabPosTwips,
          });
          break;
        }
        case "bulletList":
        case "orderedList":
        case "taskList": {
          const numId = node.type === "orderedList" ? 2 : 1;
          const level = ctx.listLevel ?? 0;
          const listItems = children.filter((c) => c.type === "listItem" || c.type === "taskItem");
          for (const item of listItems) {
            const prefix = item.type === "taskItem" ? (item.attrs?.checked ? "☑ " : "☐ ") : undefined;
            const itemChildren = (item.content ?? []) as Node[];
            let first = true;
            for (const child of itemChildren) {
              if (child.type === "paragraph") {
                out += paragraph((child.content ?? []) as Node[], {
                  numId,
                  level,
                  align: typeof child.attrs?.textAlign === "string" ? child.attrs.textAlign : undefined,
                  attrs: child.attrs,
                  tabPosTwips: ctx.tabPosTwips,
                  prefix: first ? prefix : undefined,
                });
                first = false;
              } else if (child.type === "attachment" || child.type === "sheetEmbed" || child.type === "docImage" || child.type === "pageBreak") {
                out += blocks([child], ctx);
              } else if (child.type === "bulletList" || child.type === "orderedList" || child.type === "taskList") {
                out += blocks([child], { ...ctx, listLevel: level + 1 });
              }
            }
          }
          break;
        }
        case "blockquote":
          out += blocks(children, { ...ctx, quote: (ctx.quote ?? 0) + 1 });
          break;
        case "codeBlock": {
          const code = plainText(node);
          const runs = code
            .split("\n")
            .map((line, i) => (i ? "<w:br/>" : "") + `<w:t xml:space="preserve">${esc(line)}</w:t>`)
            .join("");
          out += `<w:p><w:pPr><w:pStyle w:val="CodeBlock"/></w:pPr><w:r>${runs}</w:r></w:p>`;
          break;
        }
        case "horizontalRule":
          out += paragraph([], { border: true });
          break;
        case "table":
          out += renderTable(node, ctx);
          break;
        default:
          if (children.length) out += blocks(children, ctx);
      }
    }
    return out;
  }

  const titleParagraph = title.trim()
    ? `<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t xml:space="preserve">${esc(title)}</w:t></w:r></w:p>`
    : "";
  const body = titleParagraph + blocks((root.content ?? []) as Node[]) + (root.content?.length ? "" : paragraph([]));
  const orientAttr = effectiveSetup.orientation === "landscape" ? ' w:orient="landscape"' : "";
  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `<w:body>${body}<w:sectPr><w:pgSz w:w="${pgW}" w:h="${pgH}"${orientAttr}/><w:pgMar w:top="${marTop}" w:right="${marRight}" w:bottom="${marBottom}" w:left="${marLeft}" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const relsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>' +
    links
      .map(
        (l) =>
          `<Relationship Id="${l.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${attr(l.href)}" TargetMode="External"/>`,
      )
      .join("") +
    mediaList
      .map(({ id, path }) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${path}"/>`)
      .join("") +
    "</Relationships>";
  return { documentXml, relsXml, mediaList, usedExtensions };
}

function stylesXml(): string {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    "<w:docDefaults><w:rPrDefault><w:rPr>" +
    '<w:rFonts w:ascii="Aptos" w:hAnsi="Aptos" w:cs="Aptos"/>' +
    '<w:sz w:val="22"/><w:szCs w:val="22"/>' +
    "</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr>" +
    '<w:spacing w:after="160" w:line="276" w:lineRule="auto"/>' +
    "</w:pPr></w:pPrDefault></w:docDefaults>" +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>' +
    '<w:pPr><w:spacing w:after="280"/></w:pPr><w:rPr><w:b/><w:sz w:val="56"/><w:szCs w:val="56"/></w:rPr></w:style>' +
    [1, 2, 3, 4, 5, 6]
      .map(
        (level) =>
          `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>` +
          `<w:pPr><w:keepNext/><w:spacing w:before="${level === 1 ? 280 : 220}" w:after="120"/><w:outlineLvl w:val="${level - 1}"/></w:pPr>` +
          `<w:rPr><w:b/><w:sz w:val="${Math.max(22, 34 - level * 4)}"/><w:szCs w:val="${Math.max(22, 34 - level * 4)}"/></w:rPr></w:style>`,
      )
      .join("") +
    '<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/>' +
    '<w:pPr><w:pBdr><w:left w:val="single" w:sz="12" w:space="10" w:color="BFBFBF"/></w:pBdr><w:ind w:left="360"/></w:pPr>' +
    "<w:rPr><w:i/></w:rPr></w:style>" +
    '<w:style w:type="paragraph" w:styleId="CodeBlock"><w:name w:val="Code Block"/><w:basedOn w:val="Normal"/><w:qFormat/>' +
    '<w:pPr><w:pBdr><w:top w:val="single" w:sz="4" w:space="4" w:color="DDDDDD"/><w:left w:val="single" w:sz="4" w:space="4" w:color="DDDDDD"/><w:bottom w:val="single" w:sz="4" w:space="4" w:color="DDDDDD"/><w:right w:val="single" w:sz="4" w:space="4" w:color="DDDDDD"/></w:pBdr>' +
    '<w:shd w:val="clear" w:color="auto" w:fill="F5F5F5"/></w:pPr>' +
    '<w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style>' +
    '<w:style w:type="character" w:styleId="Code"><w:name w:val="Code"/><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/></w:rPr></w:style>' +
    "</w:styles>"
  );
}

function numberingXml(): string {
  const levels = Array.from({ length: 6 }, (_, l) => {
    const left = 720 + l * 360;
    return (
      `<w:lvl w:ilvl="${l}"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/>` +
      `<w:pPr><w:ind w:left="${left}" w:hanging="360"/></w:pPr>` +
      '<w:rPr><w:rFonts w:ascii="Symbol" w:hAnsi="Symbol" w:hint="default"/><w:sz w:val="20"/></w:rPr></w:lvl>'
    );
  }).join("");
  const ordered = Array.from({ length: 6 }, (_, l) => {
    const left = 720 + l * 360;
    return (
      `<w:lvl w:ilvl="${l}"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%${l + 1}."/><w:lvlJc w:val="left"/>` +
      `<w:pPr><w:ind w:left="${left}" w:hanging="360"/></w:pPr>` +
      '<w:rPr><w:sz w:val="22"/></w:rPr></w:lvl>'
    );
  }).join("");
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:abstractNum w:abstractNumId="0">${levels}</w:abstractNum>` +
    `<w:abstractNum w:abstractNumId="1">${ordered}</w:abstractNum>` +
    '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>' +
    '<w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>' +
    "</w:numbering>"
  );
}

/** Build a Word .docx file from a Tiptap JSON document, with the page title as the title. */
export function docxBlob(
  title: string,
  root: JSONContent,
  embeds: ReadonlyMap<string, DocxEmbed> = new Map(),
  pageSetup?: PageSetup,
): Blob {
  const { documentXml, relsXml, mediaList, usedExtensions } = buildDocument(title, root, embeds, pageSetup);
  const zip = zipWriter();
  const enc = new TextEncoder();
  const now = new Date();
  const iso = now.toISOString().replace(/\.\d{3}Z$/, "Z");
  const mediaTypes = [...usedExtensions]
    .filter((ext) => EXT_CONTENT_TYPE[ext])
    .map((ext) => `<Default Extension="${ext}" ContentType="${EXT_CONTENT_TYPE[ext]}"/>`)
    .join("");
  zip.add(
    "[Content_Types].xml",
    enc.encode(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        mediaTypes +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
        '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>' +
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
        '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-package.extended-properties+xml"/>' +
        "</Types>",
    ),
    now,
  );
  zip.add(
    "_rels/.rels",
    enc.encode(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
        '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>' +
        "</Relationships>",
    ),
    now,
  );
  zip.add("word/document.xml", enc.encode(documentXml), now);
  zip.add("word/_rels/document.xml.rels", enc.encode(relsXml), now);
  zip.add("word/styles.xml", enc.encode(stylesXml()), now);
  zip.add("word/numbering.xml", enc.encode(numberingXml()), now);
  zip.add(
    "docProps/core.xml",
    enc.encode(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
        'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ' +
        'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
        `<dc:title>${esc(title)}</dc:title><dc:creator>prefill Docs</dc:creator>` +
        `<dcterms:created xsi:type="dcterms:W3CDTF">${iso}</dcterms:created>` +
        `<dcterms:modified xsi:type="dcterms:W3CDTF">${iso}</dcterms:modified>` +
        "</cp:coreProperties>",
    ),
    now,
  );
  zip.add(
    "docProps/app.xml",
    enc.encode(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">' +
        "<Application>prefill Docs</Application></Properties>",
    ),
    now,
  );
  for (const part of mediaList) zip.add(`word/${part.path}`, part.bytes, now);
  return new Blob([zip.finish()], { type: DOCX_MIME });
}
