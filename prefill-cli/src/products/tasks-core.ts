


import { isList, isTask, normalize, type Content, type Entry, type List, type Task } from "../../../prefill-tasks/apps/tasks-web/src/tasks/types.ts";



import { sortLists } from "../../../prefill-tasks/apps/tasks-web/src/tasks/views.ts";
import { CliError } from "../args.ts";
import { PrefillClient } from "../client.ts";


export type LoadedTasks = {
  tasks: Entry<Task>[];
  lists: Entry<List>[];
  all: Entry<Content>[];
};

export async function loadAll(client: PrefillClient): Promise<LoadedTasks> {
  const rows = await client.listRecords<unknown>("tasks");
  const all: Entry<Content>[] = [];
  for (const r of rows) {
    const t = (r.data as { type?: unknown })?.type;
    if (t === "file" || t === "agent") continue;
    const norm = normalize(r.data);
    if (norm) all.push({ id: r.id, version: r.version, data: norm });
  }
  const tasks = all.filter(isTask);
  const lists = sortLists(all.filter(isList));
  return { tasks, lists, all };
}

export function resolveListId(lists: Entry<List>[], ref: string | undefined): string {
  if (!ref || ref.toLowerCase() === "inbox") return "";
  const byId = lists.find((l) => l.id === ref);
  if (byId) return byId.id;
  const byName = lists.find((l) => l.data.name.toLowerCase() === ref.toLowerCase());
  if (byName) return byName.id;
  throw new CliError("not_found", `Task list not found: ${ref}`);
}

export function formatTask(entry: Entry<Task>, listNames: Map<string, string>) {
  return {
    id: entry.id,
    version: entry.version,
    ...entry.data,
    listName: entry.data.list ? (listNames.get(entry.data.list) ?? null) : "Inbox",
  };
}
