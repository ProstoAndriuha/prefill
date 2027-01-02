import { parseCliArgs } from "../args.ts";
import { PrefillClient } from "../client.ts";
import { library } from "./books-library.ts";
import { annotations } from "./books-annotations.ts";
export * from "./books-core.ts";

export async function runBooks(client: PrefillClient, argv: string[]): Promise<unknown> {
  const [sub = "list", ...rest] = argv;
  const parsed = parseCliArgs(rest, ["toc", "hidden", "finished", "include-notes"]);

    switch (sub) {
    case "list":
    case "get":
    case "add":
    case "read":
    case "progress":
    case "update":
      return library(client, sub, parsed);
    case "marks":
    case "export-notes":
    default:
      return annotations(client, sub, parsed);
  }
}
