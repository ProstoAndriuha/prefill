import { unzipSync, type UnzipFileInfo } from "fflate";
import { MAX_FILE, MAX_IMAGE, MAX_MEDIA_TOTAL, MAX_XML } from "./document-import.primitives.ts";

export const SUPPORTED_MEDIA_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

export function readArchive(bytes: Uint8Array, format: "docx" | "odt", includeMedia: boolean) {
  if (bytes.byteLength > MAX_FILE) throw Error("Document exceeds the 10 MB limit.");
  const wanted = format === "docx"
    ? new Set([
      "word/document.xml",
      "word/styles.xml",
      "word/numbering.xml",
      "word/theme/theme1.xml",
      "word/_rels/document.xml.rels",
    ])
    : new Set(["content.xml", "styles.xml"]);
  let count = 0;
  let totalXml = 0;
  let totalMedia = 0;
  let hasMedia = false;
  const skippedMedia: string[] = [];
  const seen = new Set<string>();
  const parts = unzipSync(bytes, { filter: (f: UnzipFileInfo) => {
    if (++count > 5000) throw Error("Too many entries in the document.");
    const isMedia = /^(?:word\/media\/|Pictures\/)/i.test(f.name);
    if (isMedia) {
      hasMedia = true;
      if (!includeMedia || format !== "docx" || !/^word\/media\//i.test(f.name)) return false;
      const ext = f.name.split(".").pop()?.toLowerCase() ?? "";
      if (!SUPPORTED_MEDIA_EXT[ext]) {
        skippedMedia.push("unsupported");
        return false;
      }
      if (f.originalSize > MAX_IMAGE || totalMedia + f.originalSize > MAX_MEDIA_TOTAL) {
        skippedMedia.push("oversized");
        return false;
      }
      if (seen.has(f.name)) return false;
      seen.add(f.name);
      totalMedia += f.originalSize;
      return true;
    }
    if (!wanted.has(f.name)) return false;
    if (seen.has(f.name)) throw Error("Duplicate document entry.");
    seen.add(f.name);
    totalXml += f.originalSize;
    if (f.originalSize > MAX_XML || totalXml > MAX_XML * 2) throw Error("Document expands beyond the size limit.");
    return true;
  } });

  const decoder = new TextDecoder("utf-8", { fatal: true });
  const xmlParts = new Map<string, string>();
  const mediaParts = new Map<string, Uint8Array>();
  for (const [name, value] of Object.entries(parts)) {
    if (/^word\/media\//i.test(name)) {
      if (value.byteLength > MAX_IMAGE) { skippedMedia.push("oversized"); continue; }
      mediaParts.set(name.toLowerCase(), value);
    } else {
      if (value.length > MAX_XML) throw Error("Document expands beyond the size limit.");
      xmlParts.set(name, decoder.decode(value));
    }
  }
  const required = format === "docx" ? "word/document.xml" : "content.xml";
  if (!xmlParts.has(required)) throw Error("This file is not a valid " + format.toUpperCase() + " document.");
  return { xmlParts, mediaParts, hasMedia, skippedMedia };
}

/** Only inflate required entries, with a bound on declared uncompressed sizes. */
export function documentParts(bytes: Uint8Array, format: "docx" | "odt", warn?: (message: string) => void) {
  const { xmlParts, hasMedia } = readArchive(bytes, format, false);
  if (hasMedia) warn?.("Embedded images and media were omitted.");
  return xmlParts;
}
