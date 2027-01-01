import { parseCliArgs } from "../args.ts";
import { PrefillClient } from "../client.ts";
import { entries } from "./journal-entries.ts";
import { entry_actions } from "./journal-entry_actions.ts";
export * from "./journal-core.ts";

export async function runJournal(client: PrefillClient, argv: string[]): Promise<unknown> {
  const [sub = "list", ...rest] = argv;
  const parsed = parseCliArgs(rest, ["starred", "trash"]);

    switch (sub) {
    case "journals":
    case "list":
    case "get":
    case "write":
      return entries(client, sub, parsed);
    case "trash":
    case "restore":
    case "purge":
    case "search":
    case "attach":
    default:
      return entry_actions(client, sub, parsed);
  }
}
