import type { JSONContent } from "@tiptap/core";
import { MAX_NODES } from "./document-import.primitives.ts";
import { type XmlElement, named, children } from "./document-import.xml.ts";
import { type ListBlock, withLists } from "./document-import.text.ts";
import type { WordContext, WordParser } from "./document-import.word-context.ts";

export function collectBlocks(context: WordContext, parser: WordParser, el: XmlElement, depth: number): ListBlock[] {
    if (++context.visited > MAX_NODES || depth > 64) throw Error("Document is too complex.");
    const out: ListBlock[] = [];
    for (const c of children(el)) {
      const tag = c.localName;
      if (tag === "p") out.push(...parser.parseParagraph(c));
      else if (tag === "tbl") {
        const tbl = parser.parseTable(c, depth + 1);
        if (tbl) out.push(tbl);
      } else if (tag === "sdt") {
        const content = named(c, "sdtContent");
        if (content) out.push(...parser.collectBlocks(content, depth + 1));
      } else if (tag === "smartTag" || tag === "ins" || tag === "customXml" || tag === "moveTo") {
        out.push(...parser.collectBlocks(c, depth + 1));
      } else if (tag === "AlternateContent") {
        const pick = named(c, "Choice") ?? named(c, "Fallback");
        if (pick) out.push(...parser.collectBlocks(pick, depth + 1));
      }
      // del, moveFrom, sectPr, bookmarkStart/End skipped
    }
    return out;
  }

export function blocks(_context: WordContext, parser: WordParser, el: XmlElement, depth = 0): JSONContent[] {
    const collected = parser.collectBlocks(el, depth);
    // ECMA-376 §17.3.1.24: consecutive paragraphs with identical bottom borders
    // collapse the border between them, rendering only on the final paragraph.
    for (let i = 0; i < collected.length - 1; i++) {
      const a = collected[i];
      const b = collected[i + 1];
      if (!a.list && !b.list && a.node.attrs?.borderBottom && a.node.attrs.borderBottom === b.node.attrs?.borderBottom) {
        delete a.node.attrs.borderBottom;
      }
    }
    return withLists(collected);
  }
