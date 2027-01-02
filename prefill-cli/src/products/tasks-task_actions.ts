import { randomUUID } from "node:crypto";
import { type Task } from "../../../prefill-tasks/apps/tasks-web/src/tasks/types.ts";
import { nextOccurrence, ensureSuccessor } from "../../../prefill-tasks/apps/tasks-web/src/tasks/recurrence.ts";
import { CliError, requirePositional } from "../args.ts";
import type { parseCliArgs } from "../args.ts";
import type { PrefillClient } from "../client.ts";
import { loadAll, formatTask } from "./tasks-core.ts";

export async function task_actions(client: PrefillClient, sub: string, parsed: ReturnType<typeof parseCliArgs>, todayStr: string): Promise<unknown> {
  switch (sub) {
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
  }
}
