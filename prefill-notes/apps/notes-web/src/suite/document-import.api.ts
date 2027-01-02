import type { JSONContent } from "@tiptap/core";
import { validateWorkspaceFile } from "./import-formats.ts";
import { type PageSetup, paragraph, text } from "./document-import.primitives.ts";
import { readArchive, documentParts } from "./document-import.archive.ts";
import { docx } from "./document-import.word.ts";
import { odt, html } from "./document-import.other-formats.ts";

export async function importDocumentWithMeta(
  file: File,
  warn?: (message: string) => void,
): Promise<{ doc: JSONContent; pageSetup?: PageSetup }> {
  validateWorkspaceFile(file, "docs");
  const ext = file.name.split(".").at(-1)?.toLowerCase();
  if (ext === "docx") {
    const { xmlParts, mediaParts, skippedMedia } = readArchive(new Uint8Array(await file.arrayBuffer()), "docx", true);
    if (skippedMedia.length) {
      warn?.(
        skippedMedia.includes("oversized")
          ? "Some oversized embedded images were omitted."
          : "Some unsupported embedded media was omitted.",
      );
    }
    const result = docx(xmlParts, mediaParts);
    return {
      doc: result.doc.content?.length ? result.doc : { type: "doc", content: [paragraph()] },
      pageSetup: result.pageSetup,
    };
  }
  if (ext === "odt") {
    const parts = documentParts(new Uint8Array(await file.arrayBuffer()), "odt", warn);
    const doc = odt(parts);
    return { doc: doc.content?.length ? doc : { type: "doc", content: [paragraph()] } };
  }
  if (ext === "html" || ext === "htm") return { doc: html(await file.text(), warn) };
  if (ext === "md" || ext === "markdown") {
    const [{ MarkdownManager }, { default: StarterKit }, { TableKit }] = await Promise.all([
      import("@tiptap/markdown"), import("@tiptap/starter-kit"), import("@tiptap/extension-table"),
    ]);
    const doc = new MarkdownManager({
      extensions: [StarterKit.configure({ link: { openOnClick: false } }), TableKit],
    }).parse(await file.text());
    return { doc };
  }
  if (ext === "txt") {
    const source = await file.text();
    return { doc: { type: "doc", content: source.split(/\r?\n/).map((line) => paragraph(text(line))) } };
  }
  throw Error("Choose a DOCX, ODT, HTML or TXT file.");
}

/** Parse locally into editable Tiptap content. No source markup is inserted into the page. */
export async function importDocument(file: File, warn?: (message: string) => void): Promise<JSONContent> {
  const { doc } = await importDocumentWithMeta(file, warn);
  return doc;
}
