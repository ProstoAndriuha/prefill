import { type Node, textRuns, cssBorderToWord, parsePt, ptToTwips, esc } from "./docx.format.ts";
import type { WriterContext, WordWriter, ParaOpts } from "./docx.writer-context.ts";

export function inline(_context: WriterContext, parser: WordWriter, nodes: Node[] = []): string {
    return nodes
      .map((node) => {
        if (node.type === "text") {
          const run = textRuns(node.text ?? "", node.marks ?? []);
          if (run.link) return `<w:hyperlink r:id="${parser.relFor(run.link)}" w:history="1">${run.xml}</w:hyperlink>`;
          return run.xml;
        }
        if (node.type === "tabStop") return "<w:r><w:tab/></w:r>";
        if (node.type === "hardBreak") return "<w:br/>";
        if (node.type === "code") return parser.inline([{ ...node, type: "text", marks: [...(node.marks ?? []), { type: "code" }] }]);
        if (node.content?.length) return parser.inline(node.content as Node[]);
        return "";
      })
      .join("");
  }

export function paragraph(context: WriterContext, parser: WordWriter, content: Node[] = [], opts: ParaOpts = {}): string {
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
      pPr.push(`<w:tabs><w:tab w:val="right" w:pos="${opts.tabPosTwips ?? context.contentWidthTwips}"/></w:tabs>`);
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
    return `<w:p>${pPr.length ? `<w:pPr>${pPr.join("")}</w:pPr>` : ""}${prefixXml}${parser.inline(content)}</w:p>`;
  }

export function plainText(_context: WriterContext, parser: WordWriter, node: Node): string {
    if (node.type === "text") return node.text ?? "";
    return (node.content ?? []).map((c) => parser.plainText(c as Node)).join("");
  }
