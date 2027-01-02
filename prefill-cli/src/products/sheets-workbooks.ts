import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Model } from "@ironcalc/wasm-xlsx";
import { CliError, flag, hasFlag, requirePositional } from "../args.ts";
import { loadDriveItems, type DriveData } from "./drive.ts";
import type { parseCliArgs } from "../args.ts";
import type { PrefillClient } from "../client.ts";
import { ensureIronCalc, openWorkbookModel, saveWorkbookModel, workbookFromCsv, resolveSheetIndex, readSheetData } from "./sheets-core.ts";

export async function workbooks(client: PrefillClient, sub: string, parsed: ReturnType<typeof parseCliArgs>): Promise<unknown> {
  switch (sub) {
case "list": {
      let items = (await loadDriveItems(client, ["drive"])).filter((i) => i.data.type === "sheets");
      const showTrash = hasFlag(parsed, "trash");
      const parent = flag(parsed, "parent");
      const search = flag(parsed, "search")?.toLowerCase();

      items = items.filter((i) => (showTrash ? Boolean(i.data.driveTrash) : !i.data.driveTrash));
      if (parent !== undefined) items = items.filter((i) => (i.data.parent ?? "") === (parent === "/" ? "" : parent));
      if (hasFlag(parsed, "starred")) items = items.filter((i) => Boolean(i.data.star));
      if (search) items = items.filter((i) => i.data.name.toLowerCase().includes(search));

      return {
        ok: true,
        count: items.length,
        sheets: items.map((i) => ({
          id: i.id,
          version: i.version,
          name: i.data.name,
          parent: i.data.parent ?? "",
          star: Boolean(i.data.star),
          created: i.data.created,
          updated: i.data.updated ?? i.data.created,
        })),
      };
    }
case "create": {
      const name = requirePositional(parsed, 0, "name");
      const parent = flag(parsed, "parent") ?? "";
      const fromCsv = flag(parsed, "from-csv");
      const fromXlsx = flag(parsed, "from-xlsx");

      let ironcalc: string;
      if (fromCsv) {
        const csv = await readFile(fromCsv, "utf8");
        ironcalc = workbookFromCsv(csv);
      } else if (fromXlsx) {
        ensureIronCalc();
        const bytes = new Uint8Array(await readFile(fromXlsx));
        const model = Model.fromXlsx(bytes, "Workbook", "en", "UTC", "en");
        try {
          ironcalc = saveWorkbookModel(model);
        } finally {
          model.free();
        }
      } else {
        ensureIronCalc();
        const model = new Model("Workbook", "en", "UTC", "en");
        try {
          ironcalc = saveWorkbookModel(model);
        } finally {
          model.free();
        }
      }

      const id = randomUUID();
      const now = Date.now();
      const data: DriveData = {
        type: "sheets",
        name,
        created: now,
        updated: now,
        ironcalc,
        ...(parent ? { parent } : {}),
      };
      const written = await client.putRecord("drive", id, 0, data, "record");
      return { ok: true, action: "create", sheet: { id, version: written.version, name } };
    }
case "info": {
      const id = requirePositional(parsed, 0, "id");
      const rec = await client.getRecord<DriveData>("drive", id);
      if (!rec || rec.data.type !== "sheets") throw new CliError("not_found", `Spreadsheet not found: ${id}`, { status: 404 });
      const model = openWorkbookModel(rec.data);
      try {
        const props = model.getWorksheetsProperties();
        return {
          ok: true,
          id: rec.id,
          version: rec.version,
          name: rec.data.name,
          worksheets: props.map((p, index) => ({ index, name: p.name })),
        };
      } finally {
        model.free();
      }
    }
case "read": {
      const id = requirePositional(parsed, 0, "id");
      const rec = await client.getRecord<DriveData>("drive", id);
      if (!rec || rec.data.type !== "sheets") throw new CliError("not_found", `Spreadsheet not found: ${id}`, { status: 404 });
      const model = openWorkbookModel(rec.data);
      try {
        model.evaluate();
        const sheet = resolveSheetIndex(model, flag(parsed, "sheet"));
        const data = readSheetData(model, sheet.index, flag(parsed, "range"));
        return {
          ok: true,
          id: rec.id,
          version: rec.version,
          name: rec.data.name,
          sheet: sheet.name,
          sheetIndex: sheet.index,
          ...data,
        };
      } finally {
        model.free();
      }
    }
  }
}
