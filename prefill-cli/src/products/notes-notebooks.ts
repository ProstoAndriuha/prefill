import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import type { FileRec, Notebook, Page } from "../../../prefill-notes/apps/notes-web/src/notes/types.ts";
import { canMoveFolder, pathOf, subtree } from "../../../prefill-notes/apps/notes-web/src/notes/tree.ts";
import { CliError, flag, requirePositional } from "../args.ts";
import { MAX_INLINE_FILE_BYTES } from "../client.ts";
import { guessMime } from "../mime.ts";
import type { parseCliArgs } from "../args.ts";
import type { PrefillClient } from "../client.ts";
import { loadAll, resolveNotebookId } from "./notes-core.ts";

export async function notebooks(client: PrefillClient, sub: string, parsed: ReturnType<typeof parseCliArgs>): Promise<unknown> {
  switch (sub) {
case "notebooks": {
      const action = parsed.positionals[0];
      const { notebooks, pages } = await loadAll(client);
      const liveNotebooks = notebooks.filter((n) => !n.data.trash);
      if (!action || action === "list") {
        return {
          ok: true,
          notebooks: liveNotebooks.map((n) => ({
            id: n.id,
            version: n.version,
            name: n.data.name,
            parent: n.data.parent ?? null,
            path: pathOf(liveNotebooks, n.id).map((x) => x.data.name).join("/"),
            created: n.data.created,
          })),
        };
      }
      if (action === "create") {
        const name = requirePositional(parsed, 1, "name");
        const parentRef = flag(parsed, "parent");
        const parent = parentRef ? resolveNotebookId(notebooks, parentRef) : null;
        const id = randomUUID();
        const data: Notebook = {
          type: "notebook",
          name,
          cover: 0,
          created: Date.now(),
          ...(parent ? { parent } : {}),
        };
        const written = await client.putRecord("notes", id, 0, data, "record");
        return { ok: true, action: "notebooks:create", notebook: { id, version: written.version, ...data } };
      }
      if (action === "move") {
        const id = requirePositional(parsed, 1, "id");
        const targetRef = requirePositional(parsed, 2, "parentId");
        const target = resolveNotebookId(notebooks, targetRef) || null;
        const entry = liveNotebooks.find((n) => n.id === id);
        if (!entry) throw new CliError("not_found", `Notebook not found: ${id}`, { status: 404 });
        if (!canMoveFolder(liveNotebooks, id, target)) {
          throw new CliError("invalid_move", "Cannot move a notebook into itself or one of its descendants.");
        }
        const next: Notebook = { ...entry.data, parent: target };
        const written = await client.putRecord("notes", id, entry.version, next, "record");
        return { ok: true, action: "notebooks:move", notebook: { id, version: written.version, ...next } };
      }
      if (action === "delete") {
        const id = requirePositional(parsed, 1, "id");
        const entry = liveNotebooks.find((n) => n.id === id);
        if (!entry) throw new CliError("not_found", `Notebook not found: ${id}`, { status: 404 });
        const { folderIds, pageIds } = subtree(liveNotebooks, pages.filter((p) => !p.data.trash), id);
        const group = randomUUID();
        const trash = { group, at: Date.now(), name: entry.data.name };
        for (const nb of liveNotebooks.filter((n) => folderIds.includes(n.id))) {
          await client.putRecord("notes", nb.id, nb.version, { ...nb.data, trash }, "trash");
        }
        for (const pg of pages.filter((p) => !p.data.trash && pageIds.includes(p.id))) {
          await client.putRecord("notes", pg.id, pg.version, { ...pg.data, trash }, "trash");
        }
        return { ok: true, action: "notebooks:delete", id, group, trashedCount: folderIds.length + pageIds.length };
      }
      throw new CliError("unknown_command", `Unknown notebooks action: ${action}`);
    }
case "attach": {
      const pageId = requirePositional(parsed, 0, "pageId");
      const filePath = requirePositional(parsed, 1, "filePath");
      const { pages } = await loadAll(client);
      const entry = pages.find((p) => p.id === pageId);
      if (!entry) throw new CliError("not_found", `Note page not found: ${pageId}`, { status: 404 });

      const bytes = new Uint8Array(await readFile(filePath));
      const name = flag(parsed, "name") ?? basename(filePath);
      const mime = flag(parsed, "mime") ?? guessMime(name);
      const fileId = randomUUID();
      const now = Date.now();
      const info = await client.blobsInfo("notes");

      let fileRec: FileRec;
      if (info.enabled) {
        await client.uploadBlob("notes", fileId, bytes);
        fileRec = { type: "file", name, mime, size: bytes.length, data: "", ext: true, created: now };
      } else {
        if (bytes.length > MAX_INLINE_FILE_BYTES) {
          throw new CliError("file_too_large", `File exceeds inline limit (${MAX_INLINE_FILE_BYTES} bytes) and blob storage is disabled.`);
        }
        fileRec = { type: "file", name, mime, size: bytes.length, data: Buffer.from(bytes).toString("base64"), created: now };
      }
      await client.putRecord("notes", fileId, 0, fileRec, "file");

      const embed = `::file[${fileId}]`;
      const nextBody = entry.data.body ? `${entry.data.body}\n\n${embed}` : embed;
      const updated: Page = { ...entry.data, body: nextBody, updated: now };
      const written = await client.putRecord("notes", pageId, entry.version, updated, "record");
      return {
        ok: true,
        action: "attach",
        file: { id: fileId, name, mime, size: bytes.length },
        page: { id: pageId, version: written.version, title: updated.title },
      };
    }
default:
      throw new CliError(
        "unknown_command",
        `Unknown notes subcommand: ${sub}. Expected list, get, create, update, trash, restore, purge, search, notebooks, attach.`,
      );
  }
}
