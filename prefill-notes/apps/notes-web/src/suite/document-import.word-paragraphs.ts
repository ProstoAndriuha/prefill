import type { JSONContent } from "@tiptap/core";
import { MAX_NODES, text, paragraph } from "./document-import.primitives.ts";
import { attr, type XmlElement, named, qattr, children } from "./document-import.xml.ts";
import { runPropsToMarks } from "./document-import.styles.ts";
import { type ListBlock, addMark } from "./document-import.text.ts";
import { type ParaProps, type RunProps } from "./document-import.style-types.ts";
import { parseParaProps, mergeParaProps, parseRunProps, mergeRunProps } from "./document-import.style-properties.ts";
import type { WordContext, WordParser } from "./document-import.word-context.ts";

export function headingLevelFor(_context: WordContext, _parser: WordParser, pStyleId: string | undefined, pPr: ParaProps, styleName?: string): number | undefined {
    const check = (value?: string) => {
      if (!value) return undefined;
      const m = /(?:heading|titre)\s*([1-6])(?:\s|$)/i.exec(value);
      return m ? Number(m[1]) : undefined;
    };
    const byName = check(styleName) ?? check(pStyleId);
    if (byName) return byName;
    if (pPr.outlineLvl !== undefined && pPr.outlineLvl >= 0 && pPr.outlineLvl <= 5) return pPr.outlineLvl + 1;
    return undefined;
  }

export function unwrapChildren(_context: WordContext, _parser: WordParser, el: XmlElement): XmlElement[] {
    const tag = el.localName;
    if (tag === "sdt") {
      const content = named(el, "sdtContent");
      return content ? children(content) : [];
    }
    if (tag === "AlternateContent") {
      const choice = named(el, "Choice") ?? named(el, "Fallback");
      return choice ? children(choice) : [];
    }
    return children(el);
  }

export function parseParagraph(context: WordContext, parser: WordParser, el: XmlElement): ListBlock[] {
    if (++context.visited > MAX_NODES) throw Error("Document is too complex.");
    const pPrEl = named(el, "pPr");
    const directPPr = parseParaProps(pPrEl, context.theme);
    const styleId = directPPr.pStyle ?? context.styleSheet.defaultParaStyleId;
    const resolvedStyle = context.styleSheet.resolve(styleId);
    const effPPr = mergeParaProps(resolvedStyle.pPr, directPPr);
    const hasRightTab = !!effPPr.tabs?.some((t) => t.val === "right" || t.val === "end");
    let usedRightTab = false;

    const baseRunProps = styleId ? resolvedStyle.rPr : context.styleSheet.defaultRPr;

    function inline(node: XmlElement, curRunProps: RunProps, linkHref: string | undefined, depth: number): JSONContent[] {
      if (++context.visited > MAX_NODES || depth > 64) throw Error("Document is too complex.");
      const tag = node.localName;
      if ([
        "rPr", "pPr", "del", "moveFrom", "instrText", "object",
        "bookmarkStart", "bookmarkEnd", "commentRangeStart", "commentRangeEnd",
        "commentReference", "proofErr",
      ].includes(tag)) return [];

      if (tag === "AlternateContent") {
        const imgs = parser.extractImagesFromDrawing(node, effPPr.textAlign);
        if (imgs.length) return imgs;
        const pick = named(node, "Choice") ?? named(node, "Fallback");
        return pick ? children(pick).flatMap((c) => inline(c, curRunProps, linkHref, depth + 1)) : [];
      }
      if (tag === "drawing") return parser.extractImagesFromDrawing(node, effPPr.textAlign);
      if (tag === "pict") return parser.extractImagesFromPict(node, effPPr.textAlign);

      if (tag === "t") {
        let marks = runPropsToMarks(curRunProps);
        if (linkHref) marks = addMark(marks, "link", { href: linkHref });
        return text(node.textContent ?? "", marks);
      }
      if (tag === "noBreakHyphen") {
        let marks = runPropsToMarks(curRunProps);
        if (linkHref) marks = addMark(marks, "link", { href: linkHref });
        return text("-", marks);
      }
      if (tag === "softHyphen") {
        let marks = runPropsToMarks(curRunProps);
        if (linkHref) marks = addMark(marks, "link", { href: linkHref });
        return text("\u00ad", marks);
      }
      if (tag === "br") {
        if ((attr(node, "type") ?? "").toLowerCase() === "page") return [{ type: "pageBreak" }];
        return [{ type: "hardBreak" }];
      }
      if (tag === "cr") return [{ type: "hardBreak" }];
      if (tag === "tab" || tag === "ptab") {
        const ptabRight = tag === "ptab" && ["right", "end"].includes((attr(node, "alignment") ?? "").toLowerCase());
        if (hasRightTab || ptabRight) {
          usedRightTab = true;
          return [{ type: "tabStop", attrs: { align: "right" } }];
        }
        let marks = runPropsToMarks(curRunProps);
        if (linkHref) marks = addMark(marks, "link", { href: linkHref });
        return text("\t", marks);
      }

      if (tag === "r") {
        const directRP = parseRunProps(named(node, "rPr"), context.theme);
        const charStyleRP = directRP.rStyle ? context.styleSheet.resolve(directRP.rStyle).rPr : {};
        const nextRP = mergeRunProps(mergeRunProps(curRunProps, charStyleRP), directRP);
        return children(node).flatMap((c) => inline(c, nextRP, linkHref, depth + 1));
      }
      if (tag === "hyperlink") {
        const rid = qattr(node, "r:id") ?? attr(node, "id");
        const href = rid ? context.links.get(rid) : undefined;
        return children(node).flatMap((c) => inline(c, curRunProps, href ?? linkHref, depth + 1));
      }
      if (tag === "sdt" || tag === "smartTag" || tag === "ins" || tag === "customXml" || tag === "moveTo" || tag === "fldSimple") {
        return parser.unwrapChildren(node).flatMap((c) => inline(c, curRunProps, linkHref, depth + 1));
      }
      return children(node).flatMap((c) => inline(c, curRunProps, linkHref, depth + 1));
    }

    const rawTokens = children(el).flatMap((c) => inline(c, baseRunProps, undefined, 0));

    const headingLevel = parser.headingLevelFor(styleId, effPPr, resolvedStyle.name);
    const numId = effPPr.numId;
    const ilvl = Math.max(0, Math.min(8, effPPr.ilvl ?? 0));
    let listMeta: ListBlock["list"] | undefined;
    if (numId && numId !== "0") {
      const kind = context.numbering.get(numId)?.get(ilvl) ?? context.numbering.get(numId)?.get(0);
      if (kind !== "none") {
        listMeta = { kind: kind ?? "bulletList", level: ilvl };
      }
    }

    // Build paragraph / heading attrs.
    // OOXML defaults omitted before/after spacing to 0pt (not CSS's 0.7em), and
    // list items already get indentation from <ul>/<ol> nesting so we strip Word's
    // hanging/left list indent to prevent double indentation.
    const pAttrs: Record<string, unknown> = {};
    if (effPPr.textAlign) pAttrs.textAlign = effPPr.textAlign;
    pAttrs.lineHeight = effPPr.lineHeight ?? "1.15";
    pAttrs.spaceBefore = effPPr.spaceBefore ?? "0pt";
    pAttrs.spaceAfter = effPPr.spaceAfter ?? "0pt";
    if (!listMeta) {
      if (effPPr.indentLeft !== undefined) pAttrs.indentLeft = effPPr.indentLeft;
      if (effPPr.firstLineIndent !== undefined) pAttrs.firstLineIndent = effPPr.firstLineIndent;
    }
    if (effPPr.indentRight !== undefined) pAttrs.indentRight = effPPr.indentRight;
    if (typeof effPPr.borderBottom === "string") pAttrs.borderBottom = effPPr.borderBottom;
    if (typeof effPPr.borderTop === "string") pAttrs.borderTop = effPPr.borderTop;
    if (typeof effPPr.backgroundColor === "string") pAttrs.backgroundColor = effPPr.backgroundColor;

    // Split around block-level tokens (`docImage`, `pageBreak`)
    const out: ListBlock[] = [];
    if (effPPr.pageBreakBefore) out.push({ node: { type: "pageBreak" } });

    const segments: Array<{ kind: "inline"; content: JSONContent[] } | { kind: "block"; node: JSONContent }> = [];
    let current: JSONContent[] = [];
    const flushInline = () => {
      if (current.length) {
        segments.push({ kind: "inline", content: current });
        current = [];
      }
    };
    for (const tok of rawTokens) {
      if (tok.type === "docImage" || tok.type === "pageBreak") {
        flushInline();
        segments.push({ kind: "block", node: tok });
      } else {
        current.push(tok);
      }
    }
    flushInline();

    const makeTextBlock = (content: JSONContent[], isFirst: boolean): ListBlock => {
      const attrs = { ...pAttrs };
      let finalContent = content;

      // Detect classic Word/Google Docs resume layout where 2+ default <w:tab/>
      // (often mixed with space runs) push a date/location to the right margin
      // without an explicit <w:tabs><w:tab w:val="right"/></w:tabs>.
      if (!listMeta && !usedRightTab && finalContent.length >= 2) {
        const isTabToken = (n: JSONContent) => n.type === "text" && n.text === "\t";
        const isWsOnly = (n: JSONContent) => n.type === "text" && /^[\t ]+$/.test(n.text ?? "");
        const firstTab = finalContent.findIndex(isTabToken);
        if (firstTab >= 0) {
          let lastTab = -1;
          for (let k = finalContent.length - 1; k >= 0; k--) {
            if (isTabToken(finalContent[k])) { lastTab = k; break; }
          }
          let tabCount = 0;
          let onlyWsBetween = true;
          for (let k = firstTab; k <= lastTab; k++) {
            if (isTabToken(finalContent[k])) tabCount++;
            else if (!isWsOnly(finalContent[k])) { onlyWsBetween = false; break; }
          }
          if (tabCount >= 2 && onlyWsBetween) {
            let leftEnd = firstTab;
            while (leftEnd > 0 && isWsOnly(finalContent[leftEnd - 1])) leftEnd--;
            let rightStart = lastTab + 1;
            while (rightStart < finalContent.length && isWsOnly(finalContent[rightStart])) rightStart++;
            const leftPart = finalContent.slice(0, leftEnd);
            const rightPart = finalContent.slice(rightStart);
            const hasLeft = leftPart.some((n) => n.type !== "text" || (n.text?.trim().length ?? 0) > 0);
            const hasRight = rightPart.some((n) => n.type !== "text" || (n.text?.trim().length ?? 0) > 0);
            if (hasLeft && hasRight) {
              const lastL = leftPart[leftPart.length - 1];
              if (lastL?.type === "text" && lastL.text) {
                leftPart[leftPart.length - 1] = { ...lastL, text: lastL.text.replace(/[ \t]+$/, "") };
              }
              const firstR = rightPart[0];
              if (firstR?.type === "text" && firstR.text) {
                rightPart[0] = { ...firstR, text: firstR.text.replace(/^[ \t]+/, "") };
              }
              finalContent = [
                ...leftPart.filter((n) => n.type !== "text" || (n.text?.length ?? 0) > 0),
                { type: "tabStop", attrs: { align: "right" } },
                ...rightPart.filter((n) => n.type !== "text" || (n.text?.length ?? 0) > 0),
              ];
              attrs.tabSplit = true;
            }
          }
        }
      }

      if (usedRightTab && finalContent.some((n) => n.type === "tabStop" && n.attrs?.align === "right")) {
        attrs.tabSplit = true;
      }
      const node: JSONContent = headingLevel
        ? { type: "heading", attrs: { ...attrs, level: Math.min(6, Math.max(1, headingLevel)) }, ...(finalContent.length ? { content: finalContent } : {}) }
        : paragraph(finalContent, attrs);
      return { node, ...(isFirst && listMeta ? { list: listMeta } : {}) };
    };

    const hasBlockTokens = segments.some((s) => s.kind === "block");
    if (!hasBlockTokens) {
      out.push(makeTextBlock(rawTokens, true));
    } else {
      let emittedText = false;
      for (const seg of segments) {
        if (seg.kind === "block") {
          out.push({ node: seg.node });
        } else {
          const hasMeaningful = seg.content.some((n) => n.type !== "text" || (n.text?.trim().length ?? 0) > 0);
          if (hasMeaningful) {
            out.push(makeTextBlock(seg.content, !emittedText));
            emittedText = true;
          }
        }
      }
    }
    return out;
  }
