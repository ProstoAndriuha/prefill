import { CliError, flag, readTextInput, requirePositional } from "../args.ts";
import { driveCategory, type DriveData } from "./drive.ts";
import type { parseCliArgs } from "../args.ts";
import type { PrefillClient } from "../client.ts";
import { colIndexToName, parseCellRef, openWorkbookModel, saveWorkbookModel, resolveSheetIndex } from "./sheets-core.ts";

export async function cells(client: PrefillClient, sub: string, parsed: ReturnType<typeof parseCliArgs>): Promise<unknown> {
  switch (sub) {
case "set": {
      const id = requirePositional(parsed, 0, "id");
      const cellRef = requirePositional(parsed, 1, "cell");
      const value = requirePositional(parsed, 2, "value");
      const rec = await client.getRecord<DriveData>("drive", id);
      if (!rec || rec.data.type !== "sheets") throw new CliError("not_found", `Spreadsheet not found: ${id}`, { status: 404 });

      const { row, col } = parseCellRef(cellRef);
      const model = openWorkbookModel(rec.data);
      let computed: string;
      let ironcalc: string;
      let sheetName: string;
      try {
        const sheet = resolveSheetIndex(model, flag(parsed, "sheet"));
        sheetName = sheet.name;
        model.setUserInput(sheet.index, row, col, value);
        model.evaluate();
        computed = model.getFormattedCellValue(sheet.index, row, col);
        ironcalc = saveWorkbookModel(model);
      } finally {
        model.free();
      }

      const next: DriveData = { ...rec.data, tabs: undefined, ironcalc, updated: Date.now() };
      const written = await client.putRecord("drive", id, rec.version, next, driveCategory(next));
      return {
        ok: true,
        action: "set",
        id,
        version: written.version,
        sheet: sheetName,
        cell: `${colIndexToName(col)}${row}`,
        input: value,
        value: computed,
      };
    }
case "set-range": {
      const id = requirePositional(parsed, 0, "id");
      const startCell = requirePositional(parsed, 1, "startCell");
      const rawValues = await readTextInput(flag(parsed, "values"));
      if (!rawValues) throw new CliError("missing_argument", "Provide --values '<json 2D array>' (or --values - for stdin).");
      let matrix: unknown;
      try {
        matrix = JSON.parse(rawValues);
      } catch {
        throw new CliError("invalid_json", "Flag --values must be a valid JSON 2D array, e.g. '[[\"Item\",\"Qty\"],[\"Apples\",3]]'.");
      }
      if (!Array.isArray(matrix) || !matrix.every((r) => Array.isArray(r))) {
        throw new CliError("invalid_argument", "Flag --values must be a JSON 2D array.");
      }

      const rec = await client.getRecord<DriveData>("drive", id);
      if (!rec || rec.data.type !== "sheets") throw new CliError("not_found", `Spreadsheet not found: ${id}`, { status: 404 });
      const start = parseCellRef(startCell);
      const model = openWorkbookModel(rec.data);
      let ironcalc: string;
      let sheetName: string;
      let updatedCells = 0;
      try {
        const sheet = resolveSheetIndex(model, flag(parsed, "sheet"));
        sheetName = sheet.name;
        model.pauseEvaluation();
        for (let r = 0; r < matrix.length; r++) {
          const rowArr = matrix[r] as unknown[];
          for (let c = 0; c < rowArr.length; c++) {
            const cellVal = rowArr[c];
            if (cellVal !== null && cellVal !== undefined) {
              model.setUserInput(sheet.index, start.row + r, start.col + c, String(cellVal));
              updatedCells++;
            }
          }
        }
        model.resumeEvaluation();
        ironcalc = saveWorkbookModel(model);
      } finally {
        model.free();
      }

      const next: DriveData = { ...rec.data, tabs: undefined, ironcalc, updated: Date.now() };
      const written = await client.putRecord("drive", id, rec.version, next, driveCategory(next));
      return { ok: true, action: "set-range", id, version: written.version, sheet: sheetName, startCell, updatedCells };
    }
case "sheet": {
      const action = requirePositional(parsed, 0, "add|rename");
      const id = requirePositional(parsed, 1, "id");
      const rec = await client.getRecord<DriveData>("drive", id);
      if (!rec || rec.data.type !== "sheets") throw new CliError("not_found", `Spreadsheet not found: ${id}`, { status: 404 });

      const model = openWorkbookModel(rec.data);
      let ironcalc: string;
      let worksheets: { index: number; name: string }[];
      try {
        if (action === "add") {
          const name = requirePositional(parsed, 2, "name");
          model.newSheet();
          const idx = model.getWorksheetsProperties().length - 1;
          model.renameSheet(idx, name);
        } else if (action === "rename") {
          const ref = requirePositional(parsed, 2, "sheet");
          const newName = requirePositional(parsed, 3, "newName");
          const target = resolveSheetIndex(model, ref);
          model.renameSheet(target.index, newName);
        } else {
          throw new CliError("unknown_command", `Unknown sheet action: ${action}. Expected add or rename.`);
        }
        ironcalc = saveWorkbookModel(model);
        worksheets = model.getWorksheetsProperties().map((p, index) => ({ index, name: p.name }));
      } finally {
        model.free();
      }

      const next: DriveData = { ...rec.data, tabs: undefined, ironcalc, updated: Date.now() };
      const written = await client.putRecord("drive", id, rec.version, next, driveCategory(next));
      return { ok: true, action: `sheet:${action}`, id, version: written.version, worksheets };
    }
  }
}
