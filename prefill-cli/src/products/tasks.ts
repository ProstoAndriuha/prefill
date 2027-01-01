import { dayKey } from "../../../prefill-tasks/apps/tasks-web/src/tasks/dates.ts";
import { parseCliArgs } from "../args.ts";
import { PrefillClient } from "../client.ts";
import { task_edits } from "./tasks-task_edits.ts";
import { task_actions } from "./tasks-task_actions.ts";
import { task_metadata } from "./tasks-task_metadata.ts";
export * from "./tasks-core.ts";

export async function runTasks(client: PrefillClient, argv: string[]): Promise<unknown> {
  const [sub = "list", ...rest] = argv;
  const parsed = parseCliArgs(rest, ["quick", "done", "all", "clear-due", "clear-time", "clear-remind"]);
  const todayStr = dayKey(new Date());

    switch (sub) {
    case "list":
    case "get":
    case "create":
    case "update":
      return task_edits(client, sub, parsed, todayStr);
    case "complete":
    case "reopen":
    case "delete":
    case "subtask":
      return task_actions(client, sub, parsed, todayStr);
    case "lists":
    case "tags":
    case "counts":
    case "attach":
    default:
      return task_metadata(client, sub, parsed, todayStr);
  }
}
