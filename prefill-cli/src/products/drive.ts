import { parseCliArgs } from "../args.ts";
import { PrefillClient } from "../client.ts";
import { browse } from "./drive-browse.ts";
import { files } from "./drive-files.ts";
import { organization } from "./drive-organization.ts";
import { sharing } from "./drive-sharing.ts";
export * from "./drive-core.ts";

export async function runDrive(client: PrefillClient, argv: string[]): Promise<unknown> {
  const [sub = "list", ...rest] = argv;
  const parsed = parseCliArgs(rest, ["starred", "trash", "all-sources", "public"]);

    switch (sub) {
    case "list":
    case "get":
    case "mkdir":
      return browse(client, sub, parsed);
    case "upload":
    case "download":
      return files(client, sub, parsed);
    case "rename":
    case "move":
    case "star":
    case "unstar":
    case "trash":
    case "restore":
    case "delete":
      return organization(client, sub, parsed);
    case "share":
    default:
      return sharing(client, sub, parsed);
  }
}
