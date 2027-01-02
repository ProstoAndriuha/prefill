import { randomUUID } from "node:crypto";
import { newTask, type Entry, type Priority, type Task } from "../../../prefill-tasks/apps/tasks-web/src/tasks/types.ts";
import { parseSentence } from "../../../prefill-tasks/apps/tasks-web/src/tasks/sentence.ts";
import { inList, logbook, today, upcoming, withTag } from "../../../prefill-tasks/apps/tasks-web/src/tasks/views.ts";
import { boolFlag, CliError, flag, flagAll, hasFlag, numFlag, readTextInput, requirePositional } from "../args.ts";
import type { parseCliArgs } from "../args.ts";
import type { PrefillClient } from "../client.ts";
import { loadAll, resolveListId, formatTask } from "./tasks-core.ts";

export async function task_edits(client: PrefillClient, sub: string, parsed: ReturnType<typeof parseCliArgs>, todayStr: string): Promise<unknown> {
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
  }
}
