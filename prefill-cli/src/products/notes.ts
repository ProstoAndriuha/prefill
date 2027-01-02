import { parseCliArgs } from "../args.ts";
import { PrefillClient } from "../client.ts";
import { content } from "./notes-content.ts";
import { notebooks } from "./notes-notebooks.ts";
export * from "./notes-core.ts";

export async function runNotes(client: PrefillClient, argv: string[]): Promise<unknown> {
  const [sub = "list", ...rest] = argv;
  const parsed = parseCliArgs(rest, ["starred", "trash"]);

    switch (sub) {
    case "list":
    case "get":
    case "create":
    case "update":
    case "trash":
    case "restore":
    case "purge":
    case "search":
      return content(client, sub, parsed);
    case "notebooks":
    case "attach":
    default:
      return notebooks(client, sub, parsed);
  }
}
