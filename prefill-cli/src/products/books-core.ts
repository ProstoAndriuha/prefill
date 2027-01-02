import { createHash } from "node:crypto";

import { posix as posixPath } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { bookKey, initial, tags as parseTags, type Reading } from "../../../prefill-notes/apps/notes-web/src/suite/books/model.ts";

import { CliError } from "../args.ts";
import { PrefillClient } from "../client.ts";
import { loadDriveItems, type DriveItem } from "./drive.ts";

/** Deterministic reading record UUID matching `prefill-notes/apps/notes-web/src/suite/books/library.ts`. */
export function readingRecordId(fileKey: string): string {
  const hex = createHash("sha256").update(`books/${fileKey}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function isBookItem(item: DriveItem): boolean {
  if (item.data.type !== "file" || item.data.driveTrash) return false;
  const name = item.data.name.toLowerCase();
  const mime = (item.data.mime ?? "").toLowerCase();
  return name.endsWith(".epub") || name.endsWith(".pdf") || mime === "application/epub+zip" || mime === "application/pdf";
}

export function defaultTitle(filename: string): string {
  return filename.replace(/\.(epub|pdf)$/i, "");
}

export type BookEntry = {
  fileKey: string;
  readingId: string;
  item: DriveItem;
  reading: Reading;
  readingVersion: number;
};

export async function loadLibrary(client: PrefillClient): Promise<BookEntry[]> {
  const [driveRows, allItems] = await Promise.all([
    client.listRecords<Record<string, unknown>>("drive"),
    loadDriveItems(client, ["drive", "notes", "journal", "tasks"]),
  ]);
  const readingsByFile = new Map<string, { id: string; version: number; data: Reading }>();
  for (const r of driveRows) {
    if (r.data.type === "reading" && typeof r.data.file === "string") {
      readingsByFile.set(r.data.file, { id: r.id, version: r.version, data: r.data as unknown as Reading });
    }
  }
  const books = allItems.filter(isBookItem);
  return books.map((item) => {
    const key = bookKey(item);
    const existing = readingsByFile.get(key);
    return {
      fileKey: key,
      readingId: existing?.id ?? readingRecordId(key),
      item,
      reading: existing?.data ?? initial(key),
      readingVersion: existing?.version ?? 0,
    };
  });
}

export function resolveBook(library: BookEntry[], ref: string): BookEntry {
  const found =
    library.find((b) => b.item.id === ref || b.fileKey === ref || b.readingId === ref) ??
    library.find((b) => (b.reading.title ?? defaultTitle(b.item.data.name)).toLowerCase() === ref.toLowerCase());
  if (!found) throw new CliError("not_found", `Book not found: ${ref}`, { status: 404 });
  return found;
}

export function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<(?:br|\/p|\/div|\/h[1-6]|\/li|\/tr)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export type ParsedEpub = {
  title: string;
  author: string;
  chapters: { index: number; href: string; title: string; text: string }[];
};

/** Pure-Node EPUB extractor using fflate (no browser DOM required). */
export function parseEpubHeadless(bytes: Uint8Array): ParsedEpub {
  const zip = unzipSync(bytes);
  const readEntry = (p: string): string | null => {
    const clean = p.replace(/^\/+/, "");
    const raw = zip[clean] ?? zip[decodeURIComponent(clean)];
    return raw ? strFromU8(raw) : null;
  };

  const container = readEntry("META-INF/container.xml") ?? "";
  const opfMatch = container.match(/full-path=["']([^"']+)["']/i);
  const opfPath = opfMatch?.[1] ?? Object.keys(zip).find((k) => k.endsWith(".opf")) ?? "";
  const opfXml = opfPath ? readEntry(opfPath) ?? "" : "";
  const opfDir = opfPath.includes("/") ? posixPath.dirname(opfPath) : "";

  const title = stripHtml(opfXml.match(/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i)?.[1] ?? "");
  const author = stripHtml(opfXml.match(/<dc:creator[^>]*>([\s\S]*?)<\/dc:creator>/i)?.[1] ?? "");

  const manifest = new Map<string, string>();
  for (const m of opfXml.matchAll(/<item\s+([^>]+?)\/?>/gi)) {
    const attrs = m[1];
    const id = attrs.match(/\bid=["']([^"']+)["']/i)?.[1];
    const href = attrs.match(/\bhref=["']([^"']+)["']/i)?.[1];
    if (id && href) manifest.set(id, href);
  }

  const spineIds: string[] = [];
  for (const m of opfXml.matchAll(/<itemref\s+([^>]+?)\/?>/gi)) {
    const idref = m[1].match(/\bidref=["']([^"']+)["']/i)?.[1];
    if (idref) spineIds.push(idref);
  }

  const chapters: ParsedEpub["chapters"] = [];
  spineIds.forEach((idref, index) => {
    const href = manifest.get(idref);
    if (!href) return;
    const full = opfDir ? posixPath.normalize(`${opfDir}/${href}`) : href;
    const html = readEntry(full);
    if (!html) return;
    const heading = stripHtml(html.match(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i)?.[1] ?? "") || `Section ${index + 1}`;
    chapters.push({ index, href: full, title: heading, text: stripHtml(html) });
  });

  return { title, author, chapters };
}

export async function parsePdfHeadless(bytes: Uint8Array, pageIndex?: number) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: bytes, useWorkerFetch: false, verbosity: 0 });
  const doc = await task.promise;
  try {
    const total = doc.numPages;
    if (pageIndex !== undefined) {
      const pageNum = pageIndex + 1;
      if (pageNum < 1 || pageNum > total) {
        throw new CliError("invalid_page", `Page ${pageIndex} out of range (0..${total - 1}).`);
      }
      const page = await doc.getPage(pageNum);
      const tc = await page.getTextContent();
      const text = tc.items
        .map((it) => ("str" in it ? (it as { str: string }).str : ""))
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      return { total, page: pageIndex, text };
    }
    return { total, page: null, text: null };
  } finally {
    await task.destroy();
  }
}

export function summarizeBook(b: BookEntry) {
  const activeMarks = b.reading.marks.filter((m) => !m.deleted);
  return {
    id: b.item.id,
    fileKey: b.fileKey,
    readingId: b.readingId,
    title: b.reading.title || defaultTitle(b.item.data.name),
    author: b.reading.author ?? null,
    format: b.item.data.name.toLowerCase().endsWith(".epub") ? "epub" : "pdf",
    page: b.reading.page,
    total: b.reading.total,
    offset: b.reading.offset,
    finished: Boolean(b.reading.finished),
    hidden: Boolean(b.reading.hidden),
    collections: parseTags(b.reading.collections),
    marksCount: activeMarks.length,
    opened: b.reading.opened,
  };
}
