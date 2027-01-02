import type { JSONContent } from "@tiptap/core";
import { type PageSetup, paragraph } from "./document-import.primitives.ts";
import { createWordContext, type WordParser } from "./document-import.word-context.ts";
import { extractImagesFromDrawing, extractImagesFromPict } from "./document-import.word-images.ts";
import { headingLevelFor, unwrapChildren, parseParagraph } from "./document-import.word-paragraphs.ts";
import { parseTable } from "./document-import.word-tables.ts";
import { collectBlocks, blocks } from "./document-import.word-blocks.ts";

export function docx(xmlParts: Map<string, string>, mediaParts: Map<string, Uint8Array>): { doc: JSONContent; pageSetup?: PageSetup } {
  const context = createWordContext(xmlParts, mediaParts);
  const parser: WordParser = {
    extractImagesFromDrawing: (...args) => extractImagesFromDrawing(context, parser, ...args),
    extractImagesFromPict: (...args) => extractImagesFromPict(context, parser, ...args),
    headingLevelFor: (...args) => headingLevelFor(context, parser, ...args),
    unwrapChildren: (...args) => unwrapChildren(context, parser, ...args),
    parseParagraph: (...args) => parseParagraph(context, parser, ...args),
    parseTable: (...args) => parseTable(context, parser, ...args),
    collectBlocks: (...args) => collectBlocks(context, parser, ...args),
    blocks: (...args) => blocks(context, parser, ...args),
  };
  const content = parser.blocks(context.body);
  return {
    doc: { type: "doc", content: content.length ? content : [paragraph()] },
    ...(context.pageSetup ? { pageSetup: context.pageSetup } : {}),
  };
}
