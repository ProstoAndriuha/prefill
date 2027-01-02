import type { JSONContent } from "@tiptap/core";
import { safeLink, type Align } from "./document-import.primitives.ts";
import { parseXml, descendants, attr, type XmlElement } from "./document-import.xml.ts";
import { parseTheme } from "./document-import.theme.ts";
import { parseStyles, parseNumbering } from "./document-import.styles.ts";
import { parsePageSetup } from "./document-import.page.ts";
import { resolveZipPath, detectImageMime, bytesToBase64, type ListBlock } from "./document-import.text.ts";
import { type ParaProps } from "./document-import.style-types.ts";

export function createWordContext(xmlParts: Map<string, string>, mediaParts: Map<string, Uint8Array>) {
  const root = parseXml(xmlParts.get("word/document.xml")!);
  const body = descendants(root, "body")[0];
  if (!body) throw Error("Document body is missing.");

  const theme = parseTheme(xmlParts.get("word/theme/theme1.xml"));
  const styleSheet = parseStyles(xmlParts.get("word/styles.xml"), theme);
  const numbering = parseNumbering(xmlParts.get("word/numbering.xml"));
  const pageSetup = parsePageSetup(body);

  const rels = new Map<string, { type: string; target: string; mode?: string }>();
  if (xmlParts.has("word/_rels/document.xml.rels")) {
    for (const rel of descendants(parseXml(xmlParts.get("word/_rels/document.xml.rels")!), "Relationship")) {
      const id = attr(rel, "Id");
      const target = attr(rel, "Target");
      const type = attr(rel, "Type") ?? "";
      const mode = attr(rel, "TargetMode");
      if (id && target) rels.set(id, { type, target, mode });
    }
  }

  const links = new Map<string, string>();
  const images = new Map<string, string>(); // rId -> data URL
  for (const [id, rel] of rels) {
    if (rel.type.includes("/hyperlink")) {
      const href = safeLink(rel.target);
      if (href) links.set(id, href);
    } else if (rel.type.includes("/image") && rel.mode?.toLowerCase() !== "external") {
      const zipPath = resolveZipPath("word", rel.target);
      const data = mediaParts.get(zipPath);
      if (data) {
        const mime = detectImageMime(zipPath, data);
        if (mime) images.set(id, `data:${mime};base64,${bytesToBase64(data)}`);
      }
    }
  }


  return { body, theme, styleSheet, numbering, pageSetup, links, images, visited: 0 };
}

export type WordContext = ReturnType<typeof createWordContext>;
export interface WordParser {
  extractImagesFromDrawing(el: XmlElement, paraAlign?: Align): JSONContent[] ;
  extractImagesFromPict(el: XmlElement, paraAlign?: Align): JSONContent[] ;
  headingLevelFor(pStyleId: string | undefined, pPr: ParaProps, styleName?: string): number | undefined ;
  unwrapChildren(el: XmlElement): XmlElement[] ;
  parseParagraph(el: XmlElement): ListBlock[] ;
  parseTable(tbl: XmlElement, depth: number): ListBlock | null ;
  collectBlocks(el: XmlElement, depth: number): ListBlock[] ;
  blocks(el: XmlElement, depth?: number): JSONContent[] ;
}
