import { moveWouldCycle } from "../../../prefill-notes/apps/notes-web/src/suite/move.ts";
import { planBulkTrash } from "../../../prefill-notes/apps/notes-web/src/suite/trash.ts";
import { CliError, requirePositional } from "../args.ts";
import { type DecryptedRecord } from "../client.ts";
import type { parseCliArgs } from "../args.ts";
import type { PrefillClient } from "../client.ts";
import { type DriveData, driveCategory, loadDriveItems, summarizeItem } from "./drive-core.ts";

export async function organization(client: PrefillClient, sub: string, parsed: ReturnType<typeof parseCliArgs>): Promise<unknown> {
  switch (sub) {
case "rename": {
      const id = requirePositional(parsed, 0, "id");
      const name = requirePositional(parsed, 1, "name");
      const rec = await client.getRecord<DriveData>("drive", id);
      if (!rec) throw new CliError("not_found", `Drive item not found: ${id}`, { status: 404 });
      const next: DriveData = { ...rec.data, name, updated: Date.now() };
      const written = await client.putRecord("drive", id, rec.version, next, driveCategory(next));
      return { ok: true, action: "rename", item: summarizeItem({ id, version: written.version, source: "drive", data: next }) };
    }
case "move": {
      const id = requirePositional(parsed, 0, "id");
      const rawTarget = requirePositional(parsed, 1, "parentId");
      const target = rawTarget === "/" || rawTarget === "root" ? "" : rawTarget;
      const items = await loadDriveItems(client, ["drive"]);
      const item = items.find((i) => i.id === id);
      if (!item) throw new CliError("not_found", `Drive item not found: ${id}`, { status: 404 });
      if (target) {
        const targetFolder = items.find((i) => i.id === target && i.data.type === "folder" && !i.data.driveTrash);
        if (!targetFolder) throw new CliError("not_found", `Target folder not found: ${target}`, { status: 404 });
      }
      const nodes = items.map((i) => ({ id: i.id, type: i.data.type, parent: i.data.parent ?? "" }));
      if (moveWouldCycle(nodes, new Set([id]), target)) {
        throw new CliError("invalid_move", "Cannot move a folder into itself or one of its descendants.");
      }
      const next: DriveData = { ...item.data, parent: target || undefined, updated: Date.now() };
      const written = await client.putRecord("drive", id, item.version, next, driveCategory(next));
      return { ok: true, action: "move", item: summarizeItem({ id, version: written.version, source: "drive", data: next }) };
    }
case "star":
case "unstar": {
      const id = requirePositional(parsed, 0, "id");
      const rec = await client.getRecord<DriveData>("drive", id);
      if (!rec) throw new CliError("not_found", `Drive item not found: ${id}`, { status: 404 });
      const star = sub === "star";
      const next: DriveData = { ...rec.data, star: star || undefined, updated: Date.now() };
      const written = await client.putRecord("drive", id, rec.version, next, driveCategory(next));
      return { ok: true, action: sub, item: summarizeItem({ id, version: written.version, source: "drive", data: next }) };
    }
case "trash": {
      const id = requirePositional(parsed, 0, "id");
      const items = await loadDriveItems(client, ["drive"]);
      const item = items.find((i) => i.id === id);
      if (!item) throw new CliError("not_found", `Drive item not found: ${id}`, { status: 404 });
      const plan = planBulkTrash(items, [item]);
      if (plan.blocked.length > 0) {
        throw new CliError("folder_not_empty", `Folder "${item.data.name}" is not empty. Move or trash its children first.`);
      }
      const next: DriveData = { ...item.data, driveTrash: Date.now() };
      const written = await client.putRecord("drive", id, item.version, next, "trash");
      return { ok: true, action: "trash", id, version: written.version };
    }
case "restore": {
      const id = requirePositional(parsed, 0, "id");
      const rec = await client.getRecord<DriveData>("drive", id);
      if (!rec) throw new CliError("not_found", `Drive item not found: ${id}`, { status: 404 });
      const next: DriveData = { ...rec.data };
      delete next.driveTrash;
      const written = await client.putRecord("drive", id, rec.version, next, driveCategory(next));
      return { ok: true, action: "restore", id, version: written.version };
    }
case "delete": {
      const id = requirePositional(parsed, 0, "id");
      const rec: DecryptedRecord<DriveData> | null = await client.getRecord<DriveData>("drive", id);
      if (!rec) throw new CliError("not_found", `Drive item not found: ${id}`, { status: 404 });
      await client.deleteRecord("drive", id, rec.version);
      if (rec.data.ext) await client.deleteBlob("drive", id);
      return { ok: true, action: "delete", id };
    }
  }
}
