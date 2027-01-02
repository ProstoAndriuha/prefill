import { dayKey, parseDay } from "./dates.ts";
import { followingDue } from "./when.ts";
import { newTask, type Content, type Repeat, type Task } from "./types.ts";

export function reopenOccurrence(made: { copy: Task; repeat: Repeat } | undefined, current: Content | undefined): Partial<Task> {
  // Both local edits and newer synced records replace the data object, even within one tick.
  if (!made || current !== made.copy || made.copy.done !== null) return { done: null };
  return { done: null, repeat: made.repeat, files: made.copy.files };
}

export function nextOccurrence(t: Task, today = dayKey()): Task | null {
  if (!t.repeat || t.done != null) return null;
  const from = t.due ?? today;
  const due = followingDue(from, t.repeat);
  if (!due) return null;
  // Keep the original day across short months and non-leap years.
  const repeat = ["month", "year"].includes(t.repeat.unit) && !t.repeat.monthDay
    ? { ...t.repeat, monthDay: parseDay(from).getDate() }
    : t.repeat;
  return newTask({
    ...t,
    repeatGeneration: 0,
    repeat,
    due,
    done: null,
    subtasks: (t.subtasks ?? []).map((s) => ({ ...s, done: false })),
  });
}

function isVersionConflict(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code?: unknown }).code === "version_conflict";
}

/** Deterministic RFC 9562 UUIDv8 for a task's next occurrence so retries never create duplicates. */
export async function successorId(taskId: string, generation = 0): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("task-next:" + taskId + ":" + generation)));
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return Array.from(bytes.slice(0, 16), (b, i) => ([4, 6, 8, 10].includes(i) ? "-" : "") + b.toString(16).padStart(2, "0")).join("");
}

/** Every client creates the same child, even after unrelated edits to the parent.
 * A lost acknowledgement must never overwrite a child another device already edited. */
export async function ensureSuccessor<T>(
  parent: string, generation: number | undefined, create: (id: string) => Promise<T>,
) {
  const id = await successorId(parent, generation);
  try {
    return { id, saved: await create(id) };
  } catch (error) {
    if (!isVersionConflict(error)) throw error;
    return { id, saved: null };
  }
}
