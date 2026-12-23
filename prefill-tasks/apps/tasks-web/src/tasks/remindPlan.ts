/** Which reminder times the server should hold, and what to send to get it there. Pure, so it is tested. */
import type { Entry, Task } from "./types.ts";
import { remindAt, type RemindOptions } from "./when.ts";

export type ServerReminderEntry = number | { fireAt: number; snoozedFrom?: number | null };

function entryFireAt(entry: ServerReminderEntry): number {
  return typeof entry === "number" ? entry : entry.fireAt;
}

// An open tab cannot see snoozes made by the service worker or another device.
// Check the server again before treating elapsed reminders as cancellations.
export function needsReminderRefresh(server: Map<string, ServerReminderEntry> | null, now = Date.now()): boolean {
  if (!server) return true;
  for (const entry of server.values()) if (entryFireAt(entry) <= now - 60_000) return true;
  return false;
}

function entrySnoozedFrom(entry: ServerReminderEntry): number | null {
  return typeof entry === "number" ? null : (entry.snoozedFrom ?? null);
}

/**
 * What the server should hold: record id to time, for open, saved tasks with a reminder ahead.
 * When `server` holds a pending snoozed reminder whose `snoozedFrom` matches an open task's
 * scheduled reminder time, the snoozed fire time is preserved instead of cleared or overwritten.
 */
export function wanted(
  tasks: Entry<Task>[],
  now = Date.now(),
  o: RemindOptions = {},
  server?: Map<string, ServerReminderEntry>,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of tasks) {
    if (t.version === 0 || t.data.done !== null) continue;
    const at = remindAt(t.data.due, t.data.time, t.data.remind, o);
    if (at === null) continue;
    const existing = server?.get(t.id);
    if (existing !== undefined) {
      const snoozedFrom = entrySnoozedFrom(existing);
      const fireAt = entryFireAt(existing);
      if (snoozedFrom !== null && snoozedFrom === at && fireAt > now - 60_000) {
        out.set(t.id, fireAt);
        continue;
      }
    }
    if (at > now - 60_000) out.set(t.id, at);
  }
  return out;
}

/** The changes to send: set these, clear those. */
export function diff(
  server: Map<string, ServerReminderEntry>,
  want: Map<string, number>,
): { set: [string, number][]; clear: string[] } {
  const set: [string, number][] = [];
  const clear: string[] = [];
  for (const [id, at] of want) {
    const cur = server.get(id);
    if (cur === undefined || entryFireAt(cur) !== at) set.push([id, at]);
  }
  for (const id of server.keys()) if (!want.has(id)) clear.push(id);
  return { set, clear };
}

export type SyncRemindersResult = {
  capacityExceeded: boolean;
  retryableError: boolean;
};

/**
 * Reconcile server reminders with `want`: process cancellations first so slots are freed
 * before additions (allowing swaps at capacity and ensuring cancellations are never blocked
 * by a refused addition).
 */
export async function syncReminders(
  server: Map<string, ServerReminderEntry>,
  want: Map<string, number>,
  setReminder: (id: string, fireAt: number | null) => Promise<unknown>,
): Promise<SyncRemindersResult> {
  const { set, clear } = diff(server, want);
  let capacityExceeded = false;
  let retryableError = false;

  for (const id of clear) {
    try {
      await setReminder(id, null);
      server.delete(id);
    } catch (e) {
      const status = (e as { status?: number })?.status;
      if (status === 404) {
        // A task deleted here took its reminder with it on the server.
        server.delete(id);
      } else {
        retryableError = true;
      }
    }
  }

  for (const [id, at] of set) {
    try {
      await setReminder(id, at);
      server.set(id, { fireAt: at, snoozedFrom: null });
    } catch (e) {
      const code = (e as { code?: string })?.code;
      if (code === "too_many_reminders") {
        capacityExceeded = true;
      } else {
        retryableError = true;
      }
    }
  }

  return { capacityExceeded, retryableError };
}
