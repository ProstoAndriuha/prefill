import type { PageSetup } from "./document-import.ts";
import { type DocxEmbed, PAPER_SIZES, type Preview, type MediaEntry, type Node } from "./docx.format.ts";

export function createWriterContext(embeds: ReadonlyMap<string, DocxEmbed>, pageSetup?: PageSetup) {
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

  return { embeds, effectiveSetup, pgW, pgH, marTop, marRight, marBottom, marLeft, contentWidthTwips, mediaByKey, mediaList, usedExtensions, drawingId, links, nextId };
}

export type WriterContext = ReturnType<typeof createWriterContext>;

export type ParaOpts = {
    style?: string;
    numId?: number;
    level?: number;
    align?: string;
    border?: boolean;
    attrs?: Record<string, unknown>;
    tabPosTwips?: number;
    prefix?: string;
  };

export interface WordWriter {
  relFor(href: string): string;
  registerMedia(key: Preview | string, bytes: Uint8Array, ext: string): MediaEntry;
  pictureXml(part: MediaEntry, widthPx: number, heightPx: number, name: string, align?: string): string;
  picture(image: Preview, name: string): string;
  inline(nodes?: Node[]): string;
  paragraph(content?: Node[], opts?: ParaOpts): string;
  plainText(node: Node): string;
  renderTable(node: Node, ctx: { quote?: number; listLevel?: number }): string;
  blocks(nodes?: Node[], ctx?: { quote?: number; listLevel?: number; tabPosTwips?: number }): string;
}
