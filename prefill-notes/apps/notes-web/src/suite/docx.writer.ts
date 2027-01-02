import type { JSONContent } from "@tiptap/react";
import type { PageSetup } from "./document-import.ts";
import { type DocxEmbed, attr, type Node, esc } from "./docx.format.ts";
import { createWriterContext, type WordWriter } from "./docx.writer-context.ts";
import { relFor } from "./docx.writer-links.ts";
import { registerMedia, pictureXml, picture } from "./docx.writer-media.ts";
import { inline, paragraph, plainText } from "./docx.writer-paragraphs.ts";
import { renderTable } from "./docx.writer-tables.ts";
import { blocks } from "./docx.writer-blocks.ts";

export function buildDocument(title: string, root: JSONContent, embeds: ReadonlyMap<string, DocxEmbed>, pageSetup?: PageSetup) {
  const context = createWriterContext(embeds, pageSetup);
  const parser: WordWriter = {
    relFor: (...args) => relFor(context, parser, ...args),
    registerMedia: (...args) => registerMedia(context, parser, ...args),
    pictureXml: (...args) => pictureXml(context, parser, ...args),
    picture: (...args) => picture(context, parser, ...args),
    inline: (...args) => inline(context, parser, ...args),
    paragraph: (...args) => paragraph(context, parser, ...args),
    plainText: (...args) => plainText(context, parser, ...args),
    renderTable: (...args) => renderTable(context, parser, ...args),
    blocks: (...args) => blocks(context, parser, ...args),
  };


  const titleParagraph = title.trim()
    ? `<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t xml:space="preserve">${esc(title)}</w:t></w:r></w:p>`
    : "";
  const body = titleParagraph + parser.blocks((root.content ?? []) as Node[]) + (root.content?.length ? "" : parser.paragraph([]));
  const orientAttr = context.effectiveSetup.orientation === "landscape" ? ' w:orient="landscape"' : "";
  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `<w:body>${body}<w:sectPr><w:pgSz w:w="${context.pgW}" w:h="${context.pgH}"${orientAttr}/><w:pgMar w:top="${context.marTop}" w:right="${context.marRight}" w:bottom="${context.marBottom}" w:left="${context.marLeft}" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const relsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>' +
    context.links
      .map(
        (l) =>
          `<Relationship Id="${l.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${attr(l.href)}" TargetMode="External"/>`,
      )
      .join("") +
    context.mediaList
      .map(({ id, path }) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${path}"/>`)
      .join("") +
    "</Relationships>";
  return { documentXml, relsXml, mediaList: context.mediaList, usedExtensions: context.usedExtensions };

}
