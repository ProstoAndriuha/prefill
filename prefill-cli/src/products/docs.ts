import { parseCliArgs } from "../args.ts";
import { PrefillClient } from "../client.ts";
import { documents } from "./docs-documents.ts";
export * from "./docs-core.ts";

export async function runDocs(client: PrefillClient, argv: string[]): Promise<unknown> {
  const [sub = "list", ...rest] = argv;
  const parsed = parseCliArgs(rest, ["starred", "trash"]);

    switch (sub) {
    case "list":
    case "get":
    case "create":
    case "update":
    case "export":
    case "trash":
    case "delete":
    default:
      return documents(client, sub, parsed);
  }
}
