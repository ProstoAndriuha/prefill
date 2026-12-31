import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import {
  isList,
  isTask,
  newTask,
  normalize,
  type Content,
  type Entry,
  type List,
  type Priority,
  type Task,
} from "../../../prefill-tasks/apps/tasks-web/src/tasks/types.ts";
import { dayKey } from "../../../prefill-tasks/apps/tasks-web/src/tasks/dates.ts";
import { nextOccurrence, ensureSuccessor } from "../../../prefill-tasks/apps/tasks-web/src/tasks/recurrence.ts";
import { parseSentence } from "../../../prefill-tasks/apps/tasks-web/src/tasks/sentence.ts";
import { counts, inList, logbook, sortLists, tagNames, today, upcoming, withTag } from "../../../prefill-tasks/apps/tasks-web/src/tasks/views.ts";
import { boolFlag, CliError, flag, flagAll, hasFlag, numFlag, parseCliArgs, readTextInput, requirePositional } from "../args.ts";
import { PrefillClient } from "../client.ts";
import { guessMime } from "../mime.ts";

type LoadedTasks = {
  tasks: Entry<Task>[];
  lists: Entry<List>[];
  all: Entry<Content>[];
};

async function loadAll(client: PrefillClient): Promise<LoadedTasks> {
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

function resolveListId(lists: Entry<List>[], ref: string | undefined): string {
  if (!ref || ref.toLowerCase() === "inbox") return "";
  const byId = lists.find((l) => l.id === ref);
  if (byId) return byId.id;
  const byName = lists.find((l) => l.data.name.toLowerCase() === ref.toLowerCase());
  if (byName) return byName.id;
  throw new CliError("not_found", `Task list not found: ${ref}`);
}

function formatTask(entry: Entry<Task>, listNames: Map<string, string>) {
  return {
    id: entry.id,
    version: entry.version,
    ...entry.data,
    listName: entry.data.list ? (listNames.get(entry.data.list) ?? null) : "Inbox",
  };
}

export async function runTasks(client: PrefillClient, argv: string[]): Promise<unknown> {
  const [sub = "list", ...rest] = argv;
  const parsed = parseCliArgs(rest, ["quick", "done", "all", "clear-due", "clear-time", "clear-remind"]);
  const todayStr = dayKey(new Date());

  switch (sub) {
    case "list": {
      const { tasks, lists } = await loadAll(client);
      const listNames = new Map(lists.map((l) => [l.id, l.data.name]));
      const view = flag(parsed, "view");
      const listRef = flag(parsed, "list");
      const tag = flag(parsed, "tag");
      const search = flag(parsed, "search")?.toLowerCase();
      const showDone = boolFlag(parsed, "done");

      let result: Entry<Task>[];
      if (view === "today") {
        const t = today(tasks, todayStr);
        result = [...t.overdue, ...t.due];
      } else if (view === "upcoming") {
        result = upcoming(tasks, todayStr).groups.flatMap((g) => g.tasks);
      } else if (view === "logbook") {
        result = logbook(tasks, todayStr).groups.flatMap((g) => g.tasks);
      } else if (view === "inbox") {
        result = inList(tasks, "").open;
      } else if (listRef !== undefined) {
        const lid = resolveListId(lists, listRef);
        result = inList(tasks, lid).open;
      } else if (tag) {
        result = withTag(tasks, tag).open;
      } else {
        result = showDone ? tasks : tasks.filter((t) => t.data.done === null);
      }

      if (showDone === true && view !== "logbook") {
        result = tasks.filter((t) => t.data.done !== null);
      }
      if (search) {
        result = result.filter(
          (t) =>
            t.data.title.toLowerCase().includes(search) ||
            t.data.notes.toLowerCase().includes(search) ||
            t.data.tags.some((tg) => tg.toLowerCase().includes(search)),
        );
      }

      return {
        ok: true,
        count: result.length,
        tasks: result.map((t) => formatTask(t, listNames)),
      };
    }

    case "get": {
      const id = requirePositional(parsed, 0, "id");
      const { tasks, lists } = await loadAll(client);
      const entry = tasks.find((t) => t.id === id);
      if (!entry) throw new CliError("not_found", `Task not found: ${id}`, { status: 404 });
      const listNames = new Map(lists.map((l) => [l.id, l.data.name]));
      return { ok: true, task: formatTask(entry, listNames) };
    }

    case "create": {
      const rawTitle = requirePositional(parsed, 0, "title");
      const { lists } = await loadAll(client);
      const listNames = new Map(lists.map((l) => [l.id, l.data.name]));
      const notes = (await readTextInput(flag(parsed, "notes"))) ?? "";
      const priorityNum = numFlag(parsed, "priority");
      const priority: Priority | undefined =
        priorityNum === 0 || priorityNum === 1 || priorityNum === 2 || priorityNum === 3 ? priorityNum : undefined;

      let fields: Partial<Task> & { title: string };
      if (hasFlag(parsed, "quick")) {
        const parsedSentence = parseSentence(
          rawTitle,
          todayStr,
          lists.map((l) => ({ id: l.id, name: l.data.name })),
        );
        fields = {
          title: parsedSentence.title || rawTitle,
          due: parsedSentence.due,
          time: parsedSentence.time,
          repeat: parsedSentence.repeat,
          estimate: parsedSentence.estimate,
          tags: parsedSentence.tags,
          list: parsedSentence.list ?? "",
          priority: parsedSentence.priority ?? 0,
        };
      } else {
        fields = { title: rawTitle };
      }

      const listRef = flag(parsed, "list");
      if (listRef !== undefined) fields.list = resolveListId(lists, listRef);
      const due = flag(parsed, "due");
      if (due !== undefined) fields.due = due === "today" ? todayStr : due;
      const time = flag(parsed, "time");
      if (time !== undefined) fields.time = time;
      if (priority !== undefined) fields.priority = priority;
      const estimate = numFlag(parsed, "estimate");
      if (estimate !== undefined) fields.estimate = estimate;
      const remind = numFlag(parsed, "remind");
      if (remind !== undefined) fields.remind = remind;
      if (notes) fields.notes = notes;
      const cliTags = flagAll(parsed, "tag");
      if (cliTags.length > 0) {
        fields.tags = [...new Set([...(fields.tags ?? []), ...cliTags])];
      }
      const subtasks = flagAll(parsed, "subtask").map((title) => ({ id: randomUUID(), title, done: false }));
      if (subtasks.length > 0) fields.subtasks = subtasks;

      const id = randomUUID();
      const task = newTask(fields);
      const written = await client.putRecord("tasks", id, 0, task, "record");
      return {
        ok: true,
        action: "create",
        task: formatTask({ id, version: written.version, data: task }, listNames),
      };
    }

    case "update": {
      const id = requirePositional(parsed, 0, "id");
      const { tasks, lists } = await loadAll(client);
      const entry = tasks.find((t) => t.id === id);
      if (!entry) throw new CliError("not_found", `Task not found: ${id}`, { status: 404 });
      const listNames = new Map(lists.map((l) => [l.id, l.data.name]));

      const updated: Task = { ...entry.data, updated: Date.now() };
      const title = flag(parsed, "title");
      if (title !== undefined) updated.title = title;
      const notes = await readTextInput(flag(parsed, "notes"));
      if (notes !== undefined) updated.notes = notes;
      const listRef = flag(parsed, "list");
      if (listRef !== undefined) updated.list = resolveListId(lists, listRef);
      if (hasFlag(parsed, "clear-due")) updated.due = null;
      else {
        const due = flag(parsed, "due");
        if (due !== undefined) updated.due = due === "today" ? todayStr : due;
      }
      if (hasFlag(parsed, "clear-time")) updated.time = null;
      else {
        const time = flag(parsed, "time");
        if (time !== undefined) updated.time = time;
      }
      const priorityNum = numFlag(parsed, "priority");
      if (priorityNum !== undefined) {
        if (![0, 1, 2, 3].includes(priorityNum)) throw new CliError("invalid_argument", "Priority must be 0, 1, 2, or 3");
        updated.priority = priorityNum as Priority;
      }
      const estimate = numFlag(parsed, "estimate");
      if (estimate !== undefined) updated.estimate = estimate;
      if (hasFlag(parsed, "clear-remind")) updated.remind = null;
      else {
        const remind = numFlag(parsed, "remind");
        if (remind !== undefined) updated.remind = remind;
      }
      const tags = flagAll(parsed, "tag");
      if (tags.length > 0) updated.tags = [...new Set(tags)];
      const section = flag(parsed, "section");
      if (section !== undefined) updated.section = section || null;

      const written = await client.putRecord("tasks", id, entry.version, updated, "record");
      return {
        ok: true,
        action: "update",
        task: formatTask({ id, version: written.version, data: updated }, listNames),
      };
    }

    case "complete": {
      const id = requirePositional(parsed, 0, "id");
      const { tasks, lists } = await loadAll(client);
      const entry = tasks.find((t) => t.id === id);
      if (!entry) throw new CliError("not_found", `Task not found: ${id}`, { status: 404 });
      const listNames = new Map(lists.map((l) => [l.id, l.data.name]));

      const now = Date.now();
      const next = nextOccurrence(entry.data, todayStr);
      let nextCreated: ReturnType<typeof formatTask> | null = null;

      if (next) {
        const nextTask: Task = { ...next, created: now, updated: now };
        const result = await ensureSuccessor(id, entry.data.repeatGeneration, nextId =>
          client.putRecord("tasks", nextId, 0, nextTask, "record"));
        nextCreated = formatTask({ id: result.id, version: result.saved?.version ?? 1, data: nextTask }, listNames);
      }

      const completed: Task = {
        ...entry.data,
        done: now,
        updated: now,
        // Repeating tasks hand off their attachments to the next occurrence
        ...(next ? { files: [], repeat: null, repeatGeneration: (entry.data.repeatGeneration ?? 0) + 1 } : {}),
      };
      const written = await client.putRecord("tasks", id, entry.version, completed, "record");

      return {
        ok: true,
        action: "complete",
        task: formatTask({ id, version: written.version, data: completed }, listNames),
        nextOccurrence: nextCreated,
      };
    }

    case "reopen": {
      const id = requirePositional(parsed, 0, "id");
      const { tasks, lists } = await loadAll(client);
      const entry = tasks.find((t) => t.id === id);
      if (!entry) throw new CliError("not_found", `Task not found: ${id}`, { status: 404 });
      const listNames = new Map(lists.map((l) => [l.id, l.data.name]));
      const reopened: Task = { ...entry.data, done: null, updated: Date.now() };
      const written = await client.putRecord("tasks", id, entry.version, reopened, "record");
      return {
        ok: true,
        action: "reopen",
        task: formatTask({ id, version: written.version, data: reopened }, listNames),
      };
    }

    case "delete": {
      const id = requirePositional(parsed, 0, "id");
      const { tasks } = await loadAll(client);
      const entry = tasks.find((t) => t.id === id);
      if (!entry) throw new CliError("not_found", `Task not found: ${id}`, { status: 404 });
      await client.deleteRecord("tasks", id, entry.version);
      return { ok: true, action: "delete", id };
    }

    case "subtask": {
      const action = requirePositional(parsed, 0, "add|toggle|remove");
      const taskId = requirePositional(parsed, 1, "taskId");
      const { tasks, lists } = await loadAll(client);
      const entry = tasks.find((t) => t.id === taskId);
      if (!entry) throw new CliError("not_found", `Task not found: ${taskId}`, { status: 404 });
      const listNames = new Map(lists.map((l) => [l.id, l.data.name]));

      let subtasks = [...entry.data.subtasks];
      if (action === "add") {
        const title = requirePositional(parsed, 2, "title");
        subtasks.push({ id: randomUUID(), title, done: false });
      } else if (action === "toggle") {
        const subId = requirePositional(parsed, 2, "subtaskId");
        const found = subtasks.find((s) => s.id === subId);
        if (!found) throw new CliError("not_found", `Subtask not found: ${subId}`, { status: 404 });
        subtasks = subtasks.map((s) => (s.id === subId ? { ...s, done: !s.done } : s));
      } else if (action === "remove") {
        const subId = requirePositional(parsed, 2, "subtaskId");
        subtasks = subtasks.filter((s) => s.id !== subId);
      } else {
        throw new CliError("unknown_command", `Unknown subtask action: ${action}`);
      }

      const updated: Task = { ...entry.data, subtasks, updated: Date.now() };
      const written = await client.putRecord("tasks", taskId, entry.version, updated, "record");
      return {
        ok: true,
        action: `subtask:${action}`,
        task: formatTask({ id: taskId, version: written.version, data: updated }, listNames),
      };
    }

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
