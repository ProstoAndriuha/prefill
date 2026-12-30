import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { docxBlob, type DocxEmbed } from "./docx.ts";
import { importDocumentWithMeta } from "./document-import.ts";

const ONE_PX_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

test("Word preserves editor font formatting and paragraph alignment", async (t) => {
  const read = await archive(t, docxBlob("Formatted", {
    type: "doc", content: [{
      type: "paragraph", attrs: { textAlign: "center" },
      content: [{ type: "text", text: "Styled", marks: [{
        type: "docTextFormat", attrs: { fontFamily: "Georgia", fontSize: "16pt", color: "#c5221f" },
      }] }],
    }],
  }));
  const xml = read("word/document.xml");
  assert.match(xml, /w:ascii="Georgia"/);
  assert.match(xml, /w:sz w:val="32"/);
  assert.match(xml, /w:color w:val="c5221f"/);
  assert.match(xml, /w:jc w:val="center"/);
});

test("DOCX download is a valid Word archive with formatting, lists, tables and links", async (t) => {
  const doc = {
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Launch plan" }] },
      {
        type: "paragraph",
        content: [
          { type: "text", text: "Ship " },
          { type: "text", text: "carefully", marks: [{ type: "bold" }] },
          { type: "text", text: " with " },
          { type: "text", text: "docs", marks: [{ type: "link", attrs: { href: "https://example.com/?a=1&b=2" } }] },
          { type: "text", text: " & peace <of mind>." },
        ],
      },
      {
        type: "bulletList",
        content: [
          {
            type: "listItem",
            content: [
              { type: "paragraph", content: [{ type: "text", text: "First item" }] },
              {
                type: "orderedList",
                content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "Nested item" }] }] }],
              },
            ],
          },
        ],
      },
      { type: "codeBlock", content: [{ type: "text", text: "line one\nline two" }] },
      {
        type: "table",
        content: [
          {
            type: "tableRow",
            content: [
              { type: "tableHeader", content: [{ type: "paragraph", content: [{ type: "text", text: "Channel" }] }] },
              { type: "tableHeader", content: [{ type: "paragraph", content: [{ type: "text", text: "Budget" }] }] },
            ],
          },
          {
            type: "tableRow",
            content: [
              { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "Content" }] }] },
              { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "1200" }] }] },
            ],
          },
        ],
      },
    ],
  };
  const blob = docxBlob("Q1 launch brief", doc);
  assert.equal(blob.type, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  const read = await archive(t, blob);
  const xml = read("word/document.xml");
  assert.match(xml, /w:val="Title"/);
  assert.match(xml, /Q1 launch brief/);
  assert.match(xml, /w:val="Heading1"/);
  assert.match(xml, /<w:b\/>/);
  assert.match(xml, /w:numId w:val="1"/);
  assert.match(xml, /w:ilvl w:val="1"\/><w:numId w:val="2"/);
  assert.match(xml, /line one<\/w:t><w:br\/><w:t xml:space="preserve">line two/);
  assert.match(xml, /<w:tbl>/);
  assert.match(xml, /&amp; peace &lt;of mind&gt;\./);
  const rels = read("word/_rels/document.xml.rels");
  assert.match(rels, /Target="https:\/\/example\.com\/\?a=1&amp;b=2" TargetMode="External"/);
});

async function archive(t: TestContext, blob: Blob) {
  const dir = mkdtempSync(join(tmpdir(), "docx-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const path = join(dir, "export.docx");
  writeFileSync(path, new Uint8Array(await blob.arrayBuffer()));
  assert.match(execFileSync("unzip", ["-t", path], { encoding: "utf8" }), /No errors/);
  return (part: string, encoding: BufferEncoding = "utf8") => execFileSync("unzip", ["-p", path, part], { encoding });
}

test("Word keeps repeated image previews and a static sheet in document order", async (t) => {
  const image = { type: "attachment", attrs: { id: "private-image" } };
  const sheet = { type: "sheetEmbed", attrs: { id: "private-sheet" } };
  const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
  const png = ONE_PX_PNG;
  const doc = { type: "doc", content: [paragraph("Before"), image, sheet, image, paragraph("After")] };
  const read = await archive(t, docxBlob("Report", doc, new Map<string, DocxEmbed>([
    ["private-image", { type: "attachment", name: "A & B.png", image: { png, width: 1, height: 1 } }],
    ["private-sheet", { type: "sheetEmbed", name: "Budget", rows: [["Fruit", "Price"], ["Pears", "<5"]] }],
  ])));
  const xml = read("word/document.xml");
  assert.match(xml, /Before.*A &amp; B.png.*<w:drawing>.*Budget.*<w:tbl>.*Pears.*&lt;5.*A &amp; B.png.*<w:drawing>.*After/s);
  assert.equal(new Set([...xml.matchAll(/<wp:docPr id="(\d+)"/g)].map((m) => m[1])).size, 2);
  const rels = read("word/_rels/document.xml.rels");
  assert.equal(rels.match(/relationships\/image"/g)?.length, 1);
  assert.match(rels, /Target="media\/image1.png"/);
  assert.equal(read("word/media/image1.png", "base64"), png.toString("base64"));
  assert.match(read("[[]Content_Types].xml"), /image\/png/);
  assert.doesNotMatch(xml + rels, /private-|TargetMode="External"/);
});

test("Word labels unavailable blocks even without surrounding paragraphs", async (t) => {
  for (const type of ["sheetEmbed", "attachment"]) {
    const doc = { type: "doc", content: [{ type, attrs: { id: "private-record", url: "https://example.org/private-link" } }] };
    const read = await archive(t, docxBlob("", doc));
    const xml = read("word/document.xml");
    assert.match(xml, type === "attachment" ? /Attachment unavailable/ : /Spreadsheet unavailable/);
    assert.doesNotMatch(xml + read("word/_rels/document.xml.rels"), /private-/);
  }
});

test("Word names files without previews and never substitutes one embed kind for another", async (t) => {
  const attrs = { id: "file-id" };
  const doc = { type: "doc", content: [{ type: "attachment", attrs }, { type: "sheetEmbed", attrs }] };
  const read = await archive(t, docxBlob("", doc, new Map([["file-id", { type: "attachment", name: "Plan.pdf" }]])));
  assert.match(read("word/document.xml"), /Plan.pdf.*not included.*Spreadsheet unavailable/s);
});

test("Round-trip export -> import preserves rich formatting, tabs, images, tables, taskList, pageBreak, and pageSetup", async (t) => {
  const dataUri = `data:image/png;base64,${ONE_PX_PNG.toString("base64")}`;
  const sourceDoc = {
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 2, borderBottom: "1px solid #2563eb", spaceBefore: "10pt", spaceAfter: "4pt" },
        content: [{
          type: "text",
          text: "Summary",
          marks: [{
            type: "docTextFormat",
            attrs: {
              fontFamily: "Georgia",
              fontSize: "10.5pt",
              color: "#1f2937",
              backgroundColor: "#ffff00",
              textTransform: "uppercase",
            },
          }],
        }],
      },
      {
        type: "paragraph",
        attrs: {
          lineHeight: "1.5",
          spaceBefore: "6pt",
          spaceAfter: "4pt",
          indentLeft: "24pt",
          firstLineIndent: "-12pt",
          backgroundColor: "#f3f4f6",
          tabSplit: true,
        },
        content: [
          { type: "text", text: "Staff Engineer", marks: [{ type: "bold" }, { type: "superscript" }] },
          { type: "tabStop", attrs: { align: "right" } },
          { type: "text", text: "2023–2026", marks: [{ type: "subscript" }] },
        ],
      },
      {
        type: "taskList",
        content: [
          { type: "taskItem", attrs: { checked: true }, content: [{ type: "paragraph", content: [{ type: "text", text: "Done task" }] }] },
          { type: "taskItem", attrs: { checked: false }, content: [{ type: "paragraph", content: [{ type: "text", text: "Open task" }] }] },
        ],
      },
      {
        type: "docImage",
        attrs: { src: dataUri, alt: "Tiny badge", width: 120, align: "center" },
      },
      { type: "pageBreak" },
      {
        type: "table",
        attrs: { borderStyle: "none" },
        content: [
          {
            type: "tableRow",
            content: [
              {
                type: "tableCell",
                attrs: { colwidth: [200], rowspan: 2, backgroundColor: "#eef2ff", verticalAlign: "middle" },
                content: [{ type: "paragraph", content: [{ type: "text", text: "Left" }] }],
              },
              {
                type: "tableCell",
                attrs: { colwidth: [400], colspan: 1 },
                content: [{ type: "paragraph", content: [{ type: "text", text: "Top Right" }] }],
              },
            ],
          },
          {
            type: "tableRow",
            content: [
              {
                type: "tableCell",
                attrs: { colwidth: [400] },
                content: [{ type: "paragraph", content: [{ type: "text", text: "Bottom Right" }] }],
              },
            ],
          },
        ],
      },
    ],
  };

  const pageSetup = {
    paper: "letter" as const,
    orientation: "portrait" as const,
    marginTop: 0.5,
    marginRight: 0.75,
    marginBottom: 0.5,
    marginLeft: 0.75,
  };

  const blob = docxBlob("", sourceDoc, new Map(), pageSetup);
  const read = await archive(t, blob);
  const xml = read("word/document.xml");
  assert.match(xml, /<w:caps\/>/);
  assert.match(xml, /<w:highlight w:val="yellow"\/>/);
  assert.match(xml, /<w:sz w:val="21"\/>/);
  assert.match(xml, /<w:vertAlign w:val="superscript"\/>/);
  assert.match(xml, /<w:vertAlign w:val="subscript"\/>/);
  assert.match(xml, /<w:tabs><w:tab w:val="right" w:pos="10080"\/><\/w:tabs>/);
  assert.match(xml, /<w:br w:type="page"\/>/);
  assert.match(xml, /w:val="none"/);
  assert.match(xml, /<w:vMerge w:val="restart"\/>/);
  assert.match(xml, /<w:vMerge\/>/);
  assert.match(xml, /☑ /);
  assert.match(xml, /☐ /);

  const file = new File([await blob.arrayBuffer()], "roundtrip.docx", { type: blob.type });
  const imported = await importDocumentWithMeta(file);
  assert.deepEqual(imported.pageSetup, pageSetup);

  const blocks = imported.doc.content ?? [];
  const h2 = blocks.find((b) => b.type === "heading");
  assert.ok(h2);
  assert.equal(h2.attrs?.level, 2);
  assert.equal(h2.attrs?.borderBottom, "1px solid #2563eb");
  assert.equal(h2.attrs?.spaceBefore, "10pt");
  assert.equal(h2.attrs?.spaceAfter, "4pt");
  const h2Fmt = h2.content![0].marks?.find((m) => m.type === "docTextFormat")?.attrs;
  assert.equal(h2Fmt?.fontFamily, "Georgia");
  assert.equal(h2Fmt?.fontSize, "10.5pt");
  assert.equal(h2Fmt?.color, "#1f2937");
  assert.equal(h2Fmt?.backgroundColor, "#ffff00");
  assert.equal(h2Fmt?.textTransform, "uppercase");

  const tabPara = blocks.find((b) => b.type === "paragraph" && b.attrs?.tabSplit === true);
  assert.ok(tabPara);
  assert.equal(tabPara.attrs?.lineHeight, "1.5");
  assert.equal(tabPara.attrs?.spaceBefore, "6pt");
  assert.equal(tabPara.attrs?.spaceAfter, "4pt");
  assert.equal(tabPara.attrs?.indentLeft, "24pt");
  assert.equal(tabPara.attrs?.firstLineIndent, "-12pt");
  assert.equal(tabPara.attrs?.backgroundColor, "#f3f4f6");
  assert.ok(tabPara.content?.some((n) => n.type === "tabStop" && n.attrs?.align === "right"));

  const img = blocks.find((b) => b.type === "docImage");
  assert.ok(img);
  assert.equal(img.attrs?.width, 120);
  assert.equal(img.attrs?.align, "center");
  assert.equal(img.attrs?.alt, "Tiny badge");

  assert.equal(blocks.filter((b) => b.type === "pageBreak").length, 1);

  const table = blocks.find((b) => b.type === "table");
  assert.ok(table);
  assert.equal(table.attrs?.borderStyle, "none");
  assert.equal(table.content![0].content![0].attrs?.rowspan, 2);
  assert.equal(table.content![0].content![0].attrs?.backgroundColor, "#eef2ff");
  assert.equal(table.content![0].content![0].attrs?.verticalAlign, "middle");
  assert.deepEqual(table.content![0].content![0].attrs?.colwidth, [200]);
  assert.equal(table.content![1].content?.length, 1);
});
