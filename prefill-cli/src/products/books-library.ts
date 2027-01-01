import { bookKey, initial, tags as parseTags, type Reading } from "../../../prefill-notes/apps/notes-web/src/suite/books/model.ts";
import { boolFlag, CliError, flag, numFlag, requirePositional } from "../args.ts";
import { downloadDriveItemBytes, uploadDriveFile } from "./drive.ts";
import type { parseCliArgs } from "../args.ts";
import type { PrefillClient } from "../client.ts";
import { readingRecordId, defaultTitle, loadLibrary, resolveBook, parseEpubHeadless, parsePdfHeadless, summarizeBook } from "./books-core.ts";

export async function library(client: PrefillClient, sub: string, parsed: ReturnType<typeof parseCliArgs>): Promise<unknown> {
  switch (sub) {
case "list": {
      let library = await loadLibrary(client);
      const collection = flag(parsed, "collection")?.toLowerCase();
      const finished = boolFlag(parsed, "finished");
      const includeHidden = boolFlag(parsed, "hidden") ?? false;
      const search = flag(parsed, "search")?.toLowerCase();

      if (!includeHidden) library = library.filter((b) => !b.reading.hidden);
      if (collection) library = library.filter((b) => parseTags(b.reading.collections).some((c) => c.toLowerCase() === collection));
      if (finished !== undefined) library = library.filter((b) => Boolean(b.reading.finished) === finished);
      if (search) {
        library = library.filter((b) => {
          const title = (b.reading.title || defaultTitle(b.item.data.name)).toLowerCase();
          const author = (b.reading.author ?? "").toLowerCase();
          return title.includes(search) || author.includes(search);
        });
      }

      return { ok: true, count: library.length, books: library.map(summarizeBook) };
    }
case "get": {
      const ref = requirePositional(parsed, 0, "idOrFileKey");
      const library = await loadLibrary(client);
      const book = resolveBook(library, ref);
      return {
        ok: true,
        book: summarizeBook(book),
        marks: book.reading.marks.filter((m) => !m.deleted),
      };
    }
case "add": {
      const filePath = requirePositional(parsed, 0, "filePath");
      const uploaded = await uploadDriveFile(client, filePath, { name: flag(parsed, "name") });
      const key = bookKey(uploaded);
      const readingId = readingRecordId(key);
      const title = flag(parsed, "title") ?? defaultTitle(uploaded.data.name);
      const author = flag(parsed, "author");
      const collections = flag(parsed, "collections");

      const reading: Reading = {
        ...initial(key),
        title,
        ...(author ? { author } : {}),
        ...(collections ? { collections } : {}),
        opened: Date.now(),
      };
      const written = await client.putRecord("drive", readingId, 0, reading, "record");
      return {
        ok: true,
        action: "add",
        book: summarizeBook({ fileKey: key, readingId, item: uploaded, reading, readingVersion: written.version }),
      };
    }
case "read": {
      const ref = requirePositional(parsed, 0, "idOrFileKey");
      const library = await loadLibrary(client);
      const book = resolveBook(library, ref);
      const bytes = await downloadDriveItemBytes(client, book.item);
      const isEpub = book.item.data.name.toLowerCase().endsWith(".epub") || book.item.data.mime === "application/epub+zip";
      const pageArg = numFlag(parsed, "page");

      if (isEpub) {
        const epub = parseEpubHeadless(bytes);
        if (boolFlag(parsed, "toc") || pageArg === undefined) {
          return {
            ok: true,
            book: summarizeBook(book),
            format: "epub",
            totalChapters: epub.chapters.length,
            toc: epub.chapters.map((c) => ({ index: c.index, title: c.title, href: c.href, chars: c.text.length })),
          };
        }
        const chapter = epub.chapters[pageArg];
        if (!chapter) {
          throw new CliError("invalid_page", `Chapter ${pageArg} out of range (0..${epub.chapters.length - 1}).`);
        }
        return {
          ok: true,
          book: summarizeBook(book),
          format: "epub",
          chapter: { index: chapter.index, title: chapter.title, text: chapter.text },
        };
      }

      const pdf = await parsePdfHeadless(bytes, pageArg ?? 0);
      return {
        ok: true,
        book: summarizeBook(book),
        format: "pdf",
        totalPages: pdf.total,
        page: pdf.page,
        text: pdf.text,
      };
    }
case "progress": {
      const ref = requirePositional(parsed, 0, "idOrFileKey");
      const library = await loadLibrary(client);
      const book = resolveBook(library, ref);
      const page = numFlag(parsed, "page");
      const offset = numFlag(parsed, "offset");
      const total = numFlag(parsed, "total");
      const finished = boolFlag(parsed, "finished");

      const next: Reading = {
        ...book.reading,
        ...(page !== undefined ? { page } : {}),
        ...(offset !== undefined ? { offset } : {}),
        ...(total !== undefined ? { total } : {}),
        ...(finished !== undefined ? { finished } : {}),
        opened: Date.now(),
      };
      const written = await client.putRecord("drive", book.readingId, book.readingVersion, next, "record");
      return {
        ok: true,
        action: "progress",
        book: summarizeBook({ ...book, reading: next, readingVersion: written.version }),
      };
    }
case "update": {
      const ref = requirePositional(parsed, 0, "idOrFileKey");
      const library = await loadLibrary(client);
      const book = resolveBook(library, ref);
      const title = flag(parsed, "title");
      const author = flag(parsed, "author");
      const collections = flag(parsed, "collections");
      const hidden = boolFlag(parsed, "hidden");

      const next: Reading = {
        ...book.reading,
        ...(title !== undefined ? { title } : {}),
        ...(author !== undefined ? { author } : {}),
        ...(collections !== undefined ? { collections } : {}),
        ...(hidden !== undefined ? { hidden } : {}),
      };
      const written = await client.putRecord("drive", book.readingId, book.readingVersion, next, "record");
      return {
        ok: true,
        action: "update",
        book: summarizeBook({ ...book, reading: next, readingVersion: written.version }),
      };
    }
  }
}
