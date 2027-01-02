import { writeFile } from "node:fs/promises";
import { CliError, flag, requirePositional } from "../args.ts";
import { type DriveData } from "./drive.ts";
import type { parseCliArgs } from "../args.ts";
import type { PrefillClient } from "../client.ts";
import { openWorkbookModel, resolveSheetIndex, readSheetData, escapeCsvCell } from "./sheets-core.ts";

export async function exports(client: PrefillClient, sub: string, parsed: ReturnType<typeof parseCliArgs>): Promise<unknown> {
  switch (sub) {
case "export": {
      const id = requirePositional(parsed, 0, "id");
      const outPath = requirePositional(parsed, 1, "outPath");
      const format = (flag(parsed, "format") ?? (outPath.endsWith(".xlsx") ? "xlsx" : outPath.endsWith(".json") ? "json" : "csv")).toLowerCase();
      const rec = await client.getRecord<DriveData>("drive", id);
      if (!rec || rec.data.type !== "sheets") throw new CliError("not_found", `Spreadsheet not found: ${id}`, { status: 404 });

      const model = openWorkbookModel(rec.data);
      try {
        model.evaluate();
        if (format === "xlsx") {
          const bytes = model.toXlsx();
          await writeFile(outPath, bytes);
          return { ok: true, action: "export", id, format: "xlsx", bytes: bytes.length, outPath };
        }
        const sheet = resolveSheetIndex(model, flag(parsed, "sheet"));
        const data = readSheetData(model, sheet.index, flag(parsed, "range"));
        if (format === "json") {
          const text = JSON.stringify({ name: rec.data.name, sheet: sheet.name, ...data }, null, 2) + "\n";
          await writeFile(outPath, text, "utf8");
          return { ok: true, action: "export", id, format: "json", bytes: Buffer.byteLength(text, "utf8"), outPath };
        }
        if (format === "csv") {
          const csv = data.rows.map((r) => r.map(escapeCsvCell).join(",")).join("\n") + "\n";
          await writeFile(outPath, csv, "utf8");
          return { ok: true, action: "export", id, format: "csv", bytes: Buffer.byteLength(csv, "utf8"), outPath };
        }
        throw new CliError("invalid_argument", `Unsupported export format: ${format}. Expected csv, xlsx, or json.`);
      } finally {
        model.free();
      }
    }
case "trash": {
      const id = requirePositional(parsed, 0, "id");
      const rec = await client.getRecord<DriveData>("drive", id);
      if (!rec || rec.data.type !== "sheets") throw new CliError("not_found", `Spreadsheet not found: ${id}`, { status: 404 });
      const written = await client.putRecord("drive", id, rec.version, { ...rec.data, driveTrash: Date.now() }, "trash");
      return { ok: true, action: "trash", id, version: written.version };
    }
case "delete": {
      const id = requirePositional(parsed, 0, "id");
      const rec = await client.getRecord<DriveData>("drive", id);
      if (!rec || rec.data.type !== "sheets") throw new CliError("not_found", `Spreadsheet not found: ${id}`, { status: 404 });
      await client.deleteRecord("drive", id, rec.version);
      return { ok: true, action: "delete", id };
    }
default:
      throw new CliError(
        "unknown_command",
        `Unknown sheets subcommand: ${sub}. Expected list, create, info, read, set, set-range, sheet, export, trash, delete.`,
      );
  }
}
