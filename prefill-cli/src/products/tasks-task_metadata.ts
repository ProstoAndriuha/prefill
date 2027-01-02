import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { type List, type Task } from "../../../prefill-tasks/apps/tasks-web/src/tasks/types.ts";
import { counts, tagNames } from "../../../prefill-tasks/apps/tasks-web/src/tasks/views.ts";
import { CliError, flag, requirePositional } from "../args.ts";
import { guessMime } from "../mime.ts";
import type { parseCliArgs } from "../args.ts";
import type { PrefillClient } from "../client.ts";
import { loadAll, resolveListId, formatTask } from "./tasks-core.ts";

export async function task_metadata(client: PrefillClient, sub: string, parsed: ReturnType<typeof parseCliArgs>, todayStr: string): Promise<unknown> {
  switch (sub) {
case "lists": {
      const action = parsed.positionals[0];
      const { lists, tasks } = await loadAll(client);
      if (!action || action === "list") {
        return {
          ok: true,
          lists: lists.map((l) => ({
            id: l.id,
            version: l.version,
            ...l.data,
            openCount: tasks.filter((t) => t.data.done === null && t.data.list === l.id).length,
          })),
        };
      }
      if (action === "create") {
        const name = requirePositional(parsed, 1, "name");
        const layout = (flag(parsed, "layout") === "board" ? "board" : "list") as "list" | "board";
        const id = randomUUID();
        const maxOrder = lists.reduce((m, l) => Math.max(m, l.data.order), -1);
        const listData: List = {
          type: "list",
          name,
          pattern: lists.length % 7,
          order: maxOrder + 1,
          created: Date.now(),
          sections: [],
          layout,
        };
        const written = await client.putRecord("tasks", id, 0, listData, "record");
        return { ok: true, action: "lists:create", list: { id, version: written.version, ...listData } };
      }
      if (action === "delete") {
        const ref = requirePositional(parsed, 1, "id");
        const lid = resolveListId(lists, ref);
        const target = lists.find((l) => l.id === lid);
        if (!target) throw new CliError("not_found", `List not found: ${ref}`, { status: 404 });
        // Move tasks in this list back to Inbox before deleting list
        const affected = tasks.filter((t) => t.data.list === lid);
        for (const t of affected) {
          await client.putRecord("tasks", t.id, t.version, { ...t.data, list: "", section: null, updated: Date.now() }, "record");
        }
        await client.deleteRecord("tasks", target.id, target.version);
        return { ok: true, action: "lists:delete", id: target.id, movedToInbox: affected.length };
      }
      throw new CliError("unknown_command", `Unknown lists action: ${action}`);
    }
case "tags": {
      const { tasks } = await loadAll(client);
      const c = counts(tasks, todayStr);
      const names = tagNames(c);
      return {
        ok: true,
        tags: names.map((name) => ({
          name,
          openCount: c.tags.get(name) ?? 0,
        })),
      };
    }
case "counts": {
      const { tasks } = await loadAll(client);
      const c = counts(tasks, todayStr);
      return {
        ok: true,
        counts: {
          inbox: c.inbox,
          today: c.today,
          lists: Object.fromEntries(c.lists),
          tags: Object.fromEntries(c.tags),
        },
      };
    }
case "attach": {
      const taskId = requirePositional(parsed, 0, "taskId");
      const filePath = requirePositional(parsed, 1, "filePath");
      const { tasks, lists } = await loadAll(client);
      const entry = tasks.find((t) => t.id === taskId);
      if (!entry) throw new CliError("not_found", `Task not found: ${taskId}`, { status: 404 });

      const bytes = new Uint8Array(await readFile(filePath));
      const name = flag(parsed, "name") ?? basename(filePath);
      const mime = flag(parsed, "mime") ?? guessMime(name);
      const fileId = randomUUID();
      const now = Date.now();

      const info = await client.blobsInfo("tasks");
      if (!info.enabled) {
        throw new CliError("storage_unavailable", "Task attachment storage is not enabled on this server.");
      }
      await client.uploadBlob("tasks", fileId, bytes);
      await client.putRecord(
        "tasks",
        fileId,
        0,
        { type: "file", name, mime, size: bytes.length, created: now, ext: true, data: "" },
        "file",
      );

      const attachment = { id: fileId, name, mime, size: bytes.length, added: now };
      const updated: Task = { ...entry.data, files: [...entry.data.files, attachment], updated: now };
      const written = await client.putRecord("tasks", taskId, entry.version, updated, "record");
      const listNames = new Map(lists.map((l) => [l.id, l.data.name]));
      return {
        ok: true,
        action: "attach",
        attachment,
        task: formatTask({ id: taskId, version: written.version, data: updated }, listNames),
      };
    }
default:
      throw new CliError(
        "unknown_command",
        `Unknown tasks subcommand: ${sub}. Expected list, get, create, update, complete, reopen, delete, subtask, lists, tags, counts, attach.`,
      );
  }
}
