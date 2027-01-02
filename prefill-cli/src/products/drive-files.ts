import { writeFile } from "node:fs/promises";
import { CliError, flag, requirePositional } from "../args.ts";
import type { parseCliArgs } from "../args.ts";
import type { PrefillClient } from "../client.ts";
import { loadDriveItems, downloadDriveItemBytes, uploadDriveFile, summarizeItem } from "./drive-core.ts";

export async function files(client: PrefillClient, sub: string, parsed: ReturnType<typeof parseCliArgs>): Promise<unknown> {
  switch (sub) {
case "upload": {
      const filePath = requirePositional(parsed, 0, "filePath");
      const item = await uploadDriveFile(client, filePath, {
        name: flag(parsed, "name"),
        parent: flag(parsed, "parent"),
        mime: flag(parsed, "mime"),
      });
      return { ok: true, action: "upload", item: summarizeItem(item) };
    }
case "download": {
      const id = requirePositional(parsed, 0, "id");
      const outPath = requirePositional(parsed, 1, "outPath");
      const items = await loadDriveItems(client, ["drive", "notes", "journal", "tasks"]);
      const item = items.find((i) => i.id === id);
      if (!item) throw new CliError("not_found", `Drive item not found: ${id}`, { status: 404 });
      if (item.data.type !== "file" && item.data.type !== "image") {
        throw new CliError("not_a_file", `Item ${id} is type "${item.data.type}", not a downloadable file.`);
      }
      const bytes = await downloadDriveItemBytes(client, item);
      if (outPath === "-") {
        process.stdout.write(bytes);
        return { __rawStdoutWritten: true };
      }
      await writeFile(outPath, bytes);
      return { ok: true, action: "download", id: item.id, name: item.data.name, bytes: bytes.length, outPath };
    }
  }
}
