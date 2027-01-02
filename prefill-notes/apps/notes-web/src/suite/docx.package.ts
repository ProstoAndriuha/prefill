import type { JSONContent } from "@tiptap/react";
import { zipWriter } from "../download.ts";
import type { PageSetup } from "./document-import.ts";
import { type DocxEmbed, EXT_CONTENT_TYPE, esc, DOCX_MIME } from "./docx.format.ts";
import { buildDocument } from "./docx.writer.ts";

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
