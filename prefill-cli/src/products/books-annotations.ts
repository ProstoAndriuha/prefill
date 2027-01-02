import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { tags as parseTags, type Mark, type Reading } from "../../../prefill-notes/apps/notes-web/src/suite/books/model.ts";
import { buildNotebookExport, type NotebookExportRow } from "../../../prefill-notes/apps/notes-web/src/suite/books/notebook-export.ts";
import { CliError, flag, numFlag, readTextInput, requirePositional } from "../args.ts";
import type { parseCliArgs } from "../args.ts";
import type { PrefillClient } from "../client.ts";
import { defaultTitle, loadLibrary, resolveBook, summarizeBook } from "./books-core.ts";

export async function annotations(client: PrefillClient, sub: string, parsed: ReturnType<typeof parseCliArgs>): Promise<unknown> {
  switch (sub) {
case "marks": {
      const action = requirePositional(parsed, 0, "list|add|update|delete");
      const ref = requirePositional(parsed, 1, "idOrFileKey");
      const library = await loadLibrary(client);
      const book = resolveBook(library, ref);

      if (action === "list") {
        let marks = book.reading.marks.filter((m) => !m.deleted);
        const kind = flag(parsed, "kind")?.toLowerCase();
        const tag = flag(parsed, "tag")?.toLowerCase();
        if (kind) marks = marks.filter((m) => m.kind.toLowerCase() === kind);
        if (tag) marks = marks.filter((m) => parseTags(m.tags).some((t) => t.toLowerCase() === tag));
        return { ok: true, book: summarizeBook(book), count: marks.length, marks };
      }

      if (action === "add") {
        const page = numFlag(parsed, "page") ?? book.reading.page ?? 0;
        const kind = flag(parsed, "kind") ?? "Note";
        const color = flag(parsed, "color") ?? "#ffe066";
        const quote = await readTextInput(flag(parsed, "quote"));
        const note = await readTextInput(flag(parsed, "note"));
        const tags = flag(parsed, "tags");
        const mark: Mark = {
          id: randomUUID(),
          page,
          kind,
          color,
          updated: Date.now(),
          ...(quote ? { quote } : {}),
          ...(note ? { note } : {}),
          ...(tags ? { tags } : {}),
        };
        const next: Reading = { ...book.reading, marks: [...book.reading.marks, mark], opened: Date.now() };
        const written = await client.putRecord("drive", book.readingId, book.readingVersion, next, "record");
        return { ok: true, action: "marks:add", version: written.version, mark };
      }

      if (action === "update") {
        const markId = requirePositional(parsed, 2, "markId");
        const existing = book.reading.marks.find((m) => m.id === markId && !m.deleted);
        if (!existing) throw new CliError("not_found", `Mark not found: ${markId}`, { status: 404 });
        const quote = await readTextInput(flag(parsed, "quote"));
        const note = await readTextInput(flag(parsed, "note"));
        const color = flag(parsed, "color");
        const tags = flag(parsed, "tags");
        const updatedMark: Mark = {
          ...existing,
          ...(quote !== undefined ? { quote } : {}),
          ...(note !== undefined ? { note } : {}),
          ...(color !== undefined ? { color } : {}),
          ...(tags !== undefined ? { tags } : {}),
          updated: Date.now(),
        };
        const next: Reading = {
          ...book.reading,
          marks: book.reading.marks.map((m) => (m.id === markId ? updatedMark : m)),
        };
        const written = await client.putRecord("drive", book.readingId, book.readingVersion, next, "record");
        return { ok: true, action: "marks:update", version: written.version, mark: updatedMark };
      }

      if (action === "delete") {
        const markId = requirePositional(parsed, 2, "markId");
        const existing = book.reading.marks.find((m) => m.id === markId && !m.deleted);
        if (!existing) throw new CliError("not_found", `Mark not found: ${markId}`, { status: 404 });
        const next: Reading = {
          ...book.reading,
          marks: book.reading.marks.map((m) => (m.id === markId ? { ...m, deleted: true, updated: Date.now() } : m)),
        };
        const written = await client.putRecord("drive", book.readingId, book.readingVersion, next, "record");
        return { ok: true, action: "marks:delete", version: written.version, markId };
      }

      throw new CliError("unknown_command", `Unknown marks action: ${action}. Expected list, add, update, delete.`);
    }
case "export-notes": {
      const ref = requirePositional(parsed, 0, "idOrFileKey");
      const format = (flag(parsed, "format") ?? "md").toLowerCase();
      const outPath = flag(parsed, "out");
      const library = await loadLibrary(client);
      const book = resolveBook(library, ref);
      const bookName = book.reading.title || defaultTitle(book.item.data.name);
      const chosen = book.reading.marks.filter((m) => !m.deleted);
      const rows: NotebookExportRow[] = chosen.map((m) => ({ m, bookKey: book.fileKey, name: bookName }));
      const exported = buildNotebookExport(rows, [], {
        json: format === "json",
        includeNotes: true,
        origin: client.baseUrl,
      });
      const text = exported?.text ?? (format === "json" ? "[]" : "");
      if (outPath) {
        await writeFile(outPath, text, "utf8");
        return { ok: true, action: "export-notes", format, outPath, count: exported?.count ?? 0, bytes: Buffer.byteLength(text, "utf8") };
      }
      return { ok: true, format, count: exported?.count ?? 0, content: text };
    }
default:
      throw new CliError(
        "unknown_command",
        `Unknown books subcommand: ${sub}. Expected list, get, add, read, progress, update, marks, export-notes.`,
      );
  }
}
