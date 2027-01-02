import { CliError, hasFlag, requirePositional } from "../args.ts";
import { MAX_INLINE_FILE_BYTES } from "../client.ts";
import type { parseCliArgs } from "../args.ts";
import type { PrefillClient } from "../client.ts";
import { type DriveData, downloadDriveItemBytes } from "./drive-core.ts";

export async function sharing(client: PrefillClient, sub: string, parsed: ReturnType<typeof parseCliArgs>): Promise<unknown> {
  switch (sub) {
case "share": {
      const action = parsed.positionals[0] ?? "list";
      if (action === "list") {
        const shares = await client.listShares("drive");
        return { ok: true, shares };
      }
      if (action === "create") {
        const id = requirePositional(parsed, 1, "id");
        const rec = await client.getRecord<DriveData>("drive", id);
        if (!rec) throw new CliError("not_found", `Drive item not found: ${id}`, { status: 404 });
        const isPublic = hasFlag(parsed, "public");
        let payload: Record<string, unknown>;
        if (rec.data.type === "docs") {
          payload = { kind: "docs", name: rec.data.name, document: rec.data.document, body: rec.data.body, updated: rec.data.updated };
        } else if (rec.data.type === "sheets") {
          payload = { kind: "sheets", name: rec.data.name, ironcalc: rec.data.ironcalc, tabs: rec.data.tabs, updated: rec.data.updated };
        } else if (rec.data.type === "file" || rec.data.type === "image") {
          const bytes = await downloadDriveItemBytes(client, { id, version: rec.version, source: "drive", data: rec.data });
          if (bytes.length > MAX_INLINE_FILE_BYTES) {
            throw new CliError("file_too_large", "Files larger than 25 MiB cannot be shared as snapshots.");
          }
          payload = {
            kind: "file",
            name: rec.data.name,
            mime: rec.data.mime ?? "application/octet-stream",
            size: bytes.length,
            data: Buffer.from(bytes).toString("base64"),
            updated: rec.data.updated,
          };
        } else {
          throw new CliError("unsupported_share", `Cannot share item of type "${rec.data.type}".`);
        }
        const sealed = await client.vault.createShare(id, payload);
        const share = await client.createShare("drive", {
          token: sealed.token,
          item_id: id,
          public: isPublic,
          owner_key: sealed.ownerKey,
          ciphertext: sealed.ciphertext,
        });
        const url = isPublic ? `${client.baseUrl}/drive/s/${share.token}#k=${sealed.key}` : `${client.baseUrl}/drive/s/${share.token}`;
        return { ok: true, action: "share:create", share, url };
      }
      if (action === "delete") {
        const shareId = requirePositional(parsed, 1, "shareId");
        await client.deleteShare("drive", shareId);
        return { ok: true, action: "share:delete", shareId };
      }
      throw new CliError("unknown_command", `Unknown share action: ${action}`);
    }
default:
      throw new CliError(
        "unknown_command",
        `Unknown drive subcommand: ${sub}. Expected list, get, mkdir, upload, download, rename, move, star, unstar, trash, restore, delete, share.`,
      );
  }
}
