import { themeXml, stylesXml, numberingXml, relsXml, documentXml } from "./document-import.resume-fixture.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { zipSync, strToU8 } from "fflate";
import type { JSONContent } from "@tiptap/core";
import { documentParts, importDocument, importDocumentWithMeta } from "./document-import.ts";

const ONE_PX_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

function makeDocxFile(entries: Record<string, Uint8Array>, name = "resume.docx"): File {
  const bytes = zipSync(entries);
  return new File([bytes], name, {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
}

function findTextNodes(node: JSONContent): JSONContent[] {
  const out: JSONContent[] = [];
  if (node.type === "text") out.push(node);
  for (const child of node.content ?? []) out.push(...findTextNodes(child));
  return out;
}

function markOf(node: JSONContent, type: string) {
  return node.marks?.find((m) => m.type === type);
}

test("archive reader accepts required parts and rejects invalid archives", () => {
  const archive = zipSync({ "word/document.xml": strToU8("<document/>"), "ignored.bin": new Uint8Array(100) });
  const parts = documentParts(archive, "docx");
  assert.equal(parts.get("word/document.xml"), "<document/>");
  assert.equal(parts.has("ignored.bin"), false);
  assert.throws(() => documentParts(archive, "odt"), /not a valid ODT/);
  assert.throws(() => documentParts(new Uint8Array([1, 2, 3]), "docx"));
});

test("archive reader rejects oversized declared XML", () => {
  const archive = zipSync({ "content.xml": strToU8("x".repeat(16 * 1024 * 1024 + 1)) });
  assert.throws(() => documentParts(archive, "odt"), /expands beyond/);
});

test("imports realistic multi-section resume DOCX with styles, theme, sdt, layout table, merges, borders, tabs, lists, image, and pageSetup", async () => {
  const file = makeDocxFile({
    "word/document.xml": strToU8(documentXml),
    "word/styles.xml": strToU8(stylesXml),
    "word/numbering.xml": strToU8(numberingXml),
    "word/theme/theme1.xml": strToU8(themeXml),
    "word/_rels/document.xml.rels": strToU8(relsXml),
    "word/media/avatar.png": ONE_PX_PNG,
  });

  const warnings: string[] = [];
  const { doc, pageSetup } = await importDocumentWithMeta(file, (msg) => warnings.push(msg));
  assert.deepEqual(warnings, [], "Should not warn when PNG media imports cleanly");

  // PageSetup extracted in inches
  assert.deepEqual(pageSetup, {
    paper: "letter",
    orientation: "portrait",
    marginTop: 0.5,
    marginRight: 0.75,
    marginBottom: 0.5,
    marginLeft: 0.75,
  });

  const blocks = doc.content ?? [];

  // SDT unwrapped: header paragraph with theme shade color, <w:del> skipped, <w:ins> kept
  const headerPara = blocks[0];
  assert.equal(headerPara.type, "paragraph");
  assert.equal(headerPara.attrs?.textAlign, "center");
  const headerTexts = findTextNodes(headerPara);
  assert.equal(headerTexts.map((n) => n.text).join(""), "Jane Doe — Staff Engineer");
  const janeFmt = markOf(headerTexts[0], "docTextFormat")?.attrs;
  assert.equal(janeFmt?.fontSize, "18pt");
  assert.equal(janeFmt?.fontFamily, "Inter");
  assert.equal(janeFmt?.color, "#1c4ab0"); // #2563EB shaded by 0xBF/255

  // Embedded PNG image extracted with width = 914400 / 9525 = 96px
  const imgNode = blocks.find((b) => b.type === "docImage");
  assert.ok(imgNode);
  assert.equal(imgNode.attrs?.width, 96);
  assert.equal(imgNode.attrs?.alt, "Jane headshot");
  assert.equal(imgNode.attrs?.align, "center");
  assert.match(String(imgNode.attrs?.src), /^data:image\/png;base64,/);

  // Borderless 2-col layout table with gridSpan, vMerge, shading, colwidth, tblHeader
  const table = blocks.find((b) => b.type === "table");
  assert.ok(table);
  assert.equal(table.attrs?.borderStyle, "none");
  assert.equal(table.content?.length, 3);
  const headerRow = table.content![0];
  assert.equal(headerRow.content![0].type, "tableHeader");
  assert.equal(headerRow.content![0].attrs?.colspan, 2);
  assert.deepEqual(headerRow.content![0].attrs?.colwidth, [200, 424]);
  assert.equal(headerRow.content![0].attrs?.backgroundColor, "#eef2ff");
  assert.equal(headerRow.content![0].attrs?.verticalAlign, "middle");
  // vMerge restart gets rowspan: 2 and continuation cell omitted from row 3
  const row2 = table.content![1];
  const row3 = table.content![2];
  assert.equal(row2.content![0].attrs?.rowspan, 2);
  assert.equal(row2.content![0].attrs?.backgroundColor, "#f9fafb");
  assert.equal(row2.content![0].attrs?.borderRight, "1px solid #cbd5e1");
  assert.equal(row3.content?.length, 1);
  assert.equal(findTextNodes(row3.content![0])[0].text, "Bottom Right");

  // Heading level 4 preserved with inherited basedOn borderBottom, majorFont, caps, theme color
  const h4 = blocks.find((b) => b.type === "heading");
  assert.ok(h4);
  assert.equal(h4.attrs?.level, 4);
  assert.equal(h4.attrs?.borderBottom, "1px solid #2563eb");
  assert.equal(h4.attrs?.spaceBefore, "8pt");
  assert.equal(h4.attrs?.spaceAfter, "3pt");
  const h4Text = findTextNodes(h4)[0];
  assert.equal(markOf(h4Text, "docTextFormat")?.attrs?.fontFamily, "Georgia");
  assert.equal(markOf(h4Text, "docTextFormat")?.attrs?.textTransform, "uppercase");
  assert.equal(markOf(h4Text, "docTextFormat")?.attrs?.color, "#2563eb");
  assert.ok(markOf(h4Text, "bold"));

  // RoleLine paragraph: numId="0" cancels inherited list; right-aligned tab stop sets tabSplit: true
  const rolePara = blocks.find((b) => b.type === "paragraph" && b.attrs?.tabSplit === true);
  assert.ok(rolePara);
  assert.ok(rolePara.content?.some((n) => n.type === "tabStop" && n.attrs?.align === "right"));

  // Lists: bullet level 0 + nested level 1 + numFmt="none" excluded + lvlOverride bullet
  const bulletLists = blocks.filter((b) => b.type === "bulletList");
  assert.equal(bulletLists.length, 2);
  const firstBulletItem = bulletLists[0].content![0];
  const ledNode = findTextNodes(firstBulletItem)[0];
  assert.ok(markOf(ledNode, "superscript"));
  assert.equal(markOf(ledNode, "docTextFormat")?.attrs?.backgroundColor, "#ffff00");
  assert.equal(markOf(ledNode, "docTextFormat")?.attrs?.fontSize, "10.5pt");
  assert.equal(firstBulletItem.content!.some((n) => n.type === "bulletList"), true);
  const linkNode = findTextNodes(firstBulletItem).find((n) => n.text === "portfolio");
  assert.equal(markOf(linkNode!, "link")?.attrs?.href, "https://example.com/portfolio");

  const plainNonList = blocks.find((b) => b.type === "paragraph" && findTextNodes(b)[0]?.text === "Plain non-list item");
  assert.ok(plainNonList);

  // Cycle-safe style + pageBreakBefore + smallCaps + subscript + run shading
  const appendix = blocks.find((b) => b.type === "paragraph" && findTextNodes(b)[0]?.text === "Appendix");
  assert.ok(appendix);
  const appText = findTextNodes(appendix)[0];
  assert.ok(markOf(appText, "subscript"));
  assert.equal(markOf(appText, "docTextFormat")?.attrs?.textTransform, "small-caps");
  assert.equal(markOf(appText, "docTextFormat")?.attrs?.backgroundColor, "#e0f2fe");

  // Page breaks: 1 from pageBreakBefore + 1 from <w:br w:type="page"/>
  assert.equal(blocks.filter((b) => b.type === "pageBreak").length, 2);
  assert.ok(blocks.some((b) => b.type === "paragraph" && findTextNodes(b)[0]?.text === "Before break"));
  assert.ok(blocks.some((b) => b.type === "paragraph" && findTextNodes(b)[0]?.text === "After break"));

  // Backward-compatible importDocument returns the same doc
  const legacyDoc = await importDocument(file);
  assert.deepEqual(legacyDoc, doc);
});

test("warns when unsupported media is omitted", async () => {
  const docXml = '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Hello</w:t></w:r></w:p></w:body></w:document>';
  const file = makeDocxFile({
    "word/document.xml": strToU8(docXml),
    "word/media/vector.emf": new Uint8Array([1, 2, 3, 4]),
  });
  const warnings: string[] = [];
  const { doc } = await importDocumentWithMeta(file, (msg) => warnings.push(msg));
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /unsupported/i);
  assert.equal(findTextNodes(doc)[0]?.text, "Hello");
});

test("extracts A4 landscape page setup and supports VML pict images", async () => {
  const relsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo.png"/>
</Relationships>`;
  const docXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
            xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
            xmlns:v="urn:schemas-microsoft-com:vml"
            xmlns:o="urn:schemas-microsoft-com:office:office">
  <w:body>
    <w:p>
      <w:r>
        <w:pict>
          <v:shape style="width:120pt;height:40pt" alt="Legacy logo">
            <v:imagedata r:id="rId9" o:title="Company logo"/>
          </v:shape>
        </w:pict>
      </w:r>
    </w:p>
    <w:sectPr>
      <w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/>
    </w:sectPr>
  </w:body>
</w:document>`;
  const file = makeDocxFile({
    "word/document.xml": strToU8(docXml),
    "word/_rels/document.xml.rels": strToU8(relsXml),
    "word/media/logo.png": ONE_PX_PNG,
  });
  const { doc, pageSetup } = await importDocumentWithMeta(file);
  assert.deepEqual(pageSetup, {
    paper: "a4",
    orientation: "landscape",
    marginTop: 1,
    marginRight: 1,
    marginBottom: 1,
    marginLeft: 1,
  });
  const img = doc.content?.find((b) => b.type === "docImage");
  assert.ok(img);
  assert.equal(img.attrs?.width, 160); // 120pt * 96/72 = 160px
  assert.equal(img.attrs?.alt, "Company logo");
});
