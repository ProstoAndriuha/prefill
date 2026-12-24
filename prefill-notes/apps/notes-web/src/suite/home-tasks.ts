import { nextOccurrence } from "../../../../../prefill-tasks/apps/tasks-web/src/tasks/recurrence.ts";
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
    repeat?: Task["repeat"];
    files?: Task["files"];
    subtasks?: Task["subtasks"];
    updated?: number;
    created?: number;
    [key: string]: unknown;
  };
};

type WriteFn = (item: { id: string; source: "tasks"; version: number; data: Record<string, unknown> }) => Promise<{ version: number }>;

function isVersionConflict(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code?: unknown }).code === "version_conflict";
}

/** Deterministic RFC 9562 UUIDv8 for a task's next occurrence so retries never create duplicates. */
export async function successorId(taskId: string, version: number): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("task-next:" + taskId + ":" + version)));
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return Array.from(bytes.slice(0, 16), (b, i) => ([4, 6, 8, 10].includes(i) ? "-" : "") + b.toString(16).padStart(2, "0")).join("");
}

export function planTaskToggle(t: HomeTaskRec, nowMs: number, today?: string) {
  const occurrence = nextOccurrence(t.data as Task, today);
  const next: HomeTaskRec["data"] = {
    ...t.data,
    ...(occurrence ? { repeat: null, files: [] } : {}),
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
    const id = await successorId(t.id, t.version);
    let version = 1;
    try {
      const saved = await writeRecord({ id, source: "tasks", version: 0, data: occurrence as unknown as Record<string, unknown> });
      version = saved.version;
    } catch (e) {
      if (!isVersionConflict(e)) throw e;
    }
    created = { id, version, data: occurrence as unknown as HomeTaskRec["data"] };
  }
  const res = await writeRecord({ id: t.id, source: "tasks", version: t.version, data: next });
  return {
    updated: { id: t.id, version: res.version, data: next },
    created,
  };
}
