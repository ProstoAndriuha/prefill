import { randomUUID } from "node:crypto";
import { boolFlag, CliError, flag, hasFlag, requirePositional } from "../args.ts";
import { type Source } from "../client.ts";
import type { parseCliArgs } from "../args.ts";
import type { PrefillClient } from "../client.ts";
import { type DriveData, loadDriveItems, summarizeItem } from "./drive-core.ts";

export async function browse(client: PrefillClient, sub: string, parsed: ReturnType<typeof parseCliArgs>): Promise<unknown> {
  switch (sub) {
case "list": {
      const sources: Source[] = hasFlag(parsed, "all-sources") ? ["drive", "notes", "journal", "tasks"] : ["drive"];
      let items = await loadDriveItems(client, sources);
      const showTrash = hasFlag(parsed, "trash");
      const parent = flag(parsed, "parent");
      const type = flag(parsed, "type");
      const starred = boolFlag(parsed, "starred");
      const search = flag(parsed, "search")?.toLowerCase();

      items = items.filter((i) => (showTrash ? Boolean(i.data.driveTrash) : !i.data.driveTrash));
      if (parent !== undefined) {
        const want = parent === "/" || parent === "root" ? "" : parent;
        items = items.filter((i) => (i.data.parent ?? "") === want);
      }
      if (type) items = items.filter((i) => i.data.type === type);
      if (starred !== undefined) items = items.filter((i) => Boolean(i.data.star) === starred);
      if (search) items = items.filter((i) => i.data.name.toLowerCase().includes(search));

      return { ok: true, count: items.length, items: items.map(summarizeItem) };
    }
case "get": {
      const id = requirePositional(parsed, 0, "id");
      const sources: Source[] = hasFlag(parsed, "all-sources") ? ["drive", "notes", "journal", "tasks"] : ["drive"];
      const items = await loadDriveItems(client, sources);
      const item = items.find((i) => i.id === id);
      if (!item) throw new CliError("not_found", `Drive item not found: ${id}`, { status: 404 });
      return { ok: true, item: summarizeItem(item) };
    }
case "mkdir": {
      const name = requirePositional(parsed, 0, "name");
      const parent = flag(parsed, "parent") ?? "";
      const icon = flag(parsed, "icon");
      const color = flag(parsed, "color");
      const id = randomUUID();
      const now = Date.now();
      const data: DriveData = {
        type: "folder",
        name,
        created: now,
        updated: now,
        ...(parent ? { parent } : {}),
        ...(icon ? { icon } : {}),
        ...(color ? { color } : {}),
      };
      const written = await client.putRecord("drive", id, 0, data, "record");
      return { ok: true, action: "mkdir", folder: summarizeItem({ id, version: written.version, source: "drive", data }) };
    }
  }
}
