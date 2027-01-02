import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { MAX_PRINTS, type Entry, type FileRec, type Page } from "../../../prefill-journal/apps/journal-web/src/journal/types.ts";
import { entryText } from "../../../prefill-journal/apps/journal-web/src/journal/entries.ts";
import { CliError, flag, requirePositional } from "../args.ts";
import { MAX_INLINE_FILE_BYTES } from "../client.ts";
import { guessMime } from "../mime.ts";
import type { parseCliArgs } from "../args.ts";
import type { PrefillClient } from "../client.ts";
import { loadAll, ensureJournal, normalizeDay } from "./journal-core.ts";

export async function entry_actions(client: PrefillClient, sub: string, parsed: ReturnType<typeof parseCliArgs>): Promise<unknown> {
  switch (sub) {
case "trash": {
      const ref = requirePositional(parsed, 0, "dayOrId");
      const { journals, pages } = await loadAll(client);
      let entry: Entry<Page> | undefined;
      if (ref.toLowerCase() === "today" || /^\d{4}-\d{2}-\d{2}$/.test(ref)) {
        const day = normalizeDay(ref);
        const j = flag(parsed, "journal") ? await ensureJournal(client, journals, flag(parsed, "journal")) : undefined;
        entry = pages.find((p) => !p.data.trashed && p.data.day === day && (!j || p.data.journal === j.id));
      } else {
        entry = pages.find((p) => p.id === ref);
      }
      if (!entry) throw new CliError("not_found", `Journal entry not found: ${ref}`, { status: 404 });
      const updated: Page = { ...entry.data, trashed: Date.now() };
      const written = await client.putRecord("journal", entry.id, entry.version, updated, "trash");
      return { ok: true, action: "trash", id: entry.id, version: written.version };
    }
case "restore": {
      const id = requirePositional(parsed, 0, "id");
      const { pages } = await loadAll(client);
      const entry = pages.find((p) => p.id === id);
      if (!entry) throw new CliError("not_found", `Journal entry not found: ${id}`, { status: 404 });
      const next: Page = { ...entry.data };
      delete next.trashed;
      const written = await client.putRecord("journal", entry.id, entry.version, next, "record");
      return { ok: true, action: "restore", id: entry.id, version: written.version };
    }
case "purge": {
      const id = requirePositional(parsed, 0, "id");
      const { pages } = await loadAll(client);
      const entry = pages.find((p) => p.id === id);
      if (!entry) throw new CliError("not_found", `Journal entry not found: ${id}`, { status: 404 });
      await client.deleteRecord("journal", entry.id, entry.version);
      return { ok: true, action: "purge", id: entry.id };
    }
case "search": {
      const query = requirePositional(parsed, 0, "query").toLowerCase();
      const { pages, files } = await loadAll(client);
      const fileName = (id: string) => files.find((f) => f.id === id)?.data.name ?? "";
      const matches = pages
        .filter((p) => !p.data.trashed && entryText(p.data, fileName).toLowerCase().includes(query))
        .map((p) => ({
          id: p.id,
          day: p.data.day,
          journal: p.data.journal,
          mood: p.data.mood ?? null,
          snippet: p.data.body.slice(0, 200),
        }));
      return { ok: true, query, count: matches.length, matches };
    }
case "attach": {
      const ref = requirePositional(parsed, 0, "dayOrId");
      const filePath = requirePositional(parsed, 1, "filePath");
      const { journals, pages } = await loadAll(client);
      let entry: Entry<Page> | undefined;
      if (ref.toLowerCase() === "today" || /^\d{4}-\d{2}-\d{2}$/.test(ref)) {
        const day = normalizeDay(ref);
        const j = flag(parsed, "journal") ? await ensureJournal(client, journals, flag(parsed, "journal")) : undefined;
        entry = pages.find((p) => !p.data.trashed && p.data.day === day && (!j || p.data.journal === j.id));
      } else {
        entry = pages.find((p) => p.id === ref);
      }
      if (!entry) throw new CliError("not_found", `Journal entry not found: ${ref}`, { status: 404 });
      const prints = entry.data.prints ?? [];
      if (prints.length >= MAX_PRINTS) {
        throw new CliError("max_prints", `A journal page can hold at most ${MAX_PRINTS} prints.`);
      }

      const bytes = new Uint8Array(await readFile(filePath));
      const name = flag(parsed, "name") ?? basename(filePath);
      const mime = flag(parsed, "mime") ?? guessMime(name);
      const caption = flag(parsed, "caption");
      const fileId = randomUUID();
      const now = Date.now();
      const info = await client.blobsInfo("journal");

      let fileRec: FileRec;
      if (info.enabled) {
        await client.uploadBlob("journal", fileId, bytes);
        fileRec = { type: "file", name, mime, size: bytes.length, data: "", ext: true, created: now };
      } else {
        if (bytes.length > MAX_INLINE_FILE_BYTES) {
          throw new CliError("file_too_large", `File exceeds inline limit (${MAX_INLINE_FILE_BYTES} bytes).`);
        }
        fileRec = { type: "file", name, mime, size: bytes.length, data: Buffer.from(bytes).toString("base64"), created: now };
      }
      await client.putRecord("journal", fileId, 0, fileRec, "file");

      const print = {
        file: fileId,
        style: "instant" as const,
        stick: "tape" as const,
        x: 0.5,
        y: 0.5,
        tilt: 0,
        ...(caption ? { caption } : {}),
      };
      const updated: Page = { ...entry.data, prints: [...prints, print], updated: now };
      const written = await client.putRecord("journal", entry.id, entry.version, updated, "record");
      return {
        ok: true,
        action: "attach",
        file: { id: fileId, name, mime, size: bytes.length },
        entry: { id: entry.id, version: written.version, day: updated.day },
      };
    }
default:
      throw new CliError(
        "unknown_command",
        `Unknown journal subcommand: ${sub}. Expected journals, list, get, write, trash, restore, purge, search, attach.`,
      );
  }
}
