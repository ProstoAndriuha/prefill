// Browser integration checks for DOM-based document conversion.
import { strToU8, zipSync } from "fflate";
import type { JSONContent } from "@tiptap/core";
import { importDocument } from "./document-import";
import { docxBlob } from "./docx";

function check(value: unknown, message: string): asserts value {
  if (!value) throw Error(message);
}
function all(node: JSONContent): JSONContent[] {
  return [node, ...(node.content ?? []).flatMap(all)];
}
function has(doc: JSONContent, type: string) { return all(doc).some((n) => n.type === type); }

export async function runDocumentImportChecks() {
  const source: JSONContent = { type: "doc", content: [
    { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Project" }] },
    { type: "paragraph", attrs: { textAlign: "center" }, content: [
      { type: "text", text: "Hello", marks: [{ type: "bold" }, { type: "docTextFormat", attrs: { color: "#c5221f", fontSize: "16pt" } }] },
    ] },
    { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "Item" }] }] }] },
    { type: "table", content: [{ type: "tableRow", content: [{ type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "Cell" }] }] }] }] },
  ] };
  const blob = docxBlob("Fixture", source);
  const doc = await importDocument(new File([blob], "fixture.docx"));
  check(has(doc, "heading") && has(doc, "bulletList") && has(doc, "table"), "DOCX structure round trip");
  const hello = all(doc).find((n) => n.text === "Hello");
  check(hello?.marks?.some((m) => m.type === "bold"), "DOCX bold");
  check(hello?.marks?.some((m) => m.type === "docTextFormat" && m.attrs?.color === "#c5221f"), "DOCX color");
  check(all(doc).some((n) => n.attrs?.textAlign === "center"), "DOCX alignment");
  const odt = `<?xml version="1.0"?><office:document-content xmlns:office="urn:office" xmlns:text="urn:text" xmlns:table="urn:table" xmlns:style="urn:style" xmlns:fo="urn:fo">
  <office:automatic-styles><style:style style:name="Bold"><style:text-properties fo:font-weight="bold"/></style:style></office:automatic-styles>
  <office:body><office:text><text:h text:outline-level="2">Heading</text:h><text:p><text:span text:style-name="Bold">Bold text</text:span></text:p>
  <text:list><text:list-item><text:p>Item</text:p></text:list-item></text:list><table:table><table:table-row><table:table-cell><text:p>Cell</text:p></table:table-cell></table:table-row></table:table></office:text></office:body></office:document-content>`;
  const odtDoc = await importDocument(new File([zipSync({ "content.xml": strToU8(odt) }) as BlobPart], "fixture.odt"));
  check(has(odtDoc, "heading") && has(odtDoc, "bulletList") && has(odtDoc, "table"), "ODT structure");
  check(all(odtDoc).some((n) => n.marks?.some((m) => m.type === "bold")), "ODT style");
  const html = await importDocument(new File(['<h1>Title</h1><p><b>Bold</b> <a href="javascript:alert(1)">unsafe</a></p><script>alert(1)</script><ol><li>One</li></ol><table><tr><td>Cell</td></tr></table>'], "fixture.html"));
  check(has(html, "heading") && has(html, "orderedList") && has(html, "table"), "HTML structure");
  check(!JSON.stringify(html).includes("javascript:") && !JSON.stringify(html).includes("alert(1)"), "HTML sanitization");
  const markdown = await importDocument(new File(["# Heading\n\n**Bold** text"], "fixture.markdown"));
  check(has(markdown, "heading") && all(markdown).some((n) => n.marks?.some((m) => m.type === "bold")), "Markdown alias formatting");
  const plain = await importDocument(new File(["<b>literal</b>\nsecond line"], "fixture.txt"));
  check(all(plain).some((n) => n.text === "<b>literal</b>"), "TXT remains literal");
  const warnings: string[] = [];
  await importDocument(new File(['<p>Text<img src="https://example.com/image.png"></p>'], "media.html"), (w) => warnings.push(w));
  check(warnings.length === 1, "Media omission warning");
  let rejected = false;
  try { await importDocument(new File([zipSync({ "content.xml": strToU8('<!DOCTYPE x [<!ENTITY a "bad">]><x/>') }) as BlobPart], "bad.odt")); }
  catch { rejected = true; }
  check(rejected, "DTD rejected");
  return "DOCX round trip, ODT, HTML and unsafe XML checks passed";
}
