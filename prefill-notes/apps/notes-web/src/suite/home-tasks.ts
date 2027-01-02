import { nextOccurrence, ensureSuccessor } from "../../../../../prefill-tasks/apps/tasks-web/src/tasks/recurrence.ts";
import type { Task } from "../../../../../prefill-tasks/apps/tasks-web/src/tasks/types.ts";

export type HomeTaskRec = {
  id: string;
  version: number;
  data: {
    type?: string;
    title?: string;
    done?: number | null;
    due?: string | null;
    priority?: number;
    list?: string;
    time?: string | null;
    repeatGeneration?: number;
    repeat?: Task["repeat"];
    files?: Task["files"];
    subtasks?: Task["subtasks"];
    updated?: number;
    created?: number;
    [key: string]: unknown;
  };
};

type WriteFn = (item: { id: string; source: "tasks"; version: number; data: Record<string, unknown> }) => Promise<{ version: number }>;

export function planTaskToggle(t: HomeTaskRec, nowMs: number, today?: string) {
  const occurrence = nextOccurrence(t.data as Task, today);
  const next: HomeTaskRec["data"] = {
    ...t.data,
    ...(occurrence ? { repeat: null, files: [], repeatGeneration: (t.data.repeatGeneration ?? 0) + 1 } : {}),
    done: typeof t.data.done === "number" ? null : nowMs,
    updated: nowMs,
  };
  return { occurrence, next };
}

/**
 * Toggle a task from Prefill Home. For repeating tasks, persists the next occurrence first using a
 * deterministic id; if a retry sees `version_conflict`, the successor already exists and we proceed
 * to mark the original task done.
 */
export async function persistTaskToggle(
  t: HomeTaskRec,
  writeRecord: WriteFn,
  nowMs = Date.now(),
  today?: string,
): Promise<{ updated: HomeTaskRec; created: HomeTaskRec | null }> {
  const { occurrence, next } = planTaskToggle(t, nowMs, today);
  let created: HomeTaskRec | null = null;
  if (occurrence) {
    const { id, saved } = await ensureSuccessor(t.id, t.data.repeatGeneration, id =>
      writeRecord({ id, source: "tasks", version: 0, data: occurrence as unknown as Record<string, unknown> }));
    const version = saved?.version ?? 1;
    created = { id, version, data: occurrence as unknown as HomeTaskRec["data"] };
  }
  const res = await writeRecord({ id: t.id, source: "tasks", version: t.version, data: next });
  return {
    updated: { id: t.id, version: res.version, data: next },
    created,
  };
}
