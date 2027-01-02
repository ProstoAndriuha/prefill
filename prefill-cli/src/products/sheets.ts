import { parseCliArgs } from "../args.ts";
import { PrefillClient } from "../client.ts";
import { workbooks } from "./sheets-workbooks.ts";
import { cells } from "./sheets-cells.ts";
import { exports } from "./sheets-exports.ts";
export * from "./sheets-core.ts";

export async function runSheets(client: PrefillClient, argv: string[]): Promise<unknown> {
  const [sub = "list", ...rest] = argv;
  const parsed = parseCliArgs(rest, ["starred", "trash"]);

    switch (sub) {
    case "list":
    case "create":
    case "info":
    case "read":
      return workbooks(client, sub, parsed);
    case "set":
    case "set-range":
    case "sheet":
      return cells(client, sub, parsed);
    case "export":
    case "trash":
    case "delete":
    default:
      return exports(client, sub, parsed);
  }
}
