/**
 * Keeps the server's reminder times in step with the tasks: for each open task with a reminder,
 * the time to send it. Only the time leaves this device; which task, and what it says, don't.
 */
import { useEffect, useRef } from "react";
import { api } from "../api";
import { refreshPush } from "./push";
import { needsReminderRefresh, syncReminders, wanted, type ServerReminderEntry } from "./remindPlan";
import type { Entry, Task } from "./types";
import type { RemindOptions } from "./when";

const CAPACITY_MESSAGE = "Reminder limit reached. Clear or complete an existing reminder to schedule another.";

export function useReminderSync(
  tasks: Entry<Task>[],
  ready: boolean,
  enabled: boolean,
  options: RemindOptions = {},
  onCapacityError?: (message: string | null) => void,
) {
  const server = useRef<Map<string, ServerReminderEntry> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const busy = useRef(false);
  const latest = useRef(tasks);
  latest.current = tasks;
  const opts = useRef(options);
  opts.current = options;
  const reportCapacity = useRef(onCapacityError);
  reportCapacity.current = onCapacityError;
  const key = JSON.stringify(options);

  useEffect(() => {
    if (!ready || !enabled) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(async function sync() {
      if (busy.current) return;
      busy.current = true;
      try {
        const now = Date.now();
        if (!server.current || needsReminderRefresh(server.current, now)) {
          const initial = !server.current;
          server.current = new Map(
            (await api.reminders()).map((r) => [r.record_id, { fireAt: r.fire_at, snoozedFrom: r.snoozed_from ?? null }]),
          );
          if (initial) void refreshPush();
        }
        const { capacityExceeded, retryableError } = await syncReminders(
          server.current,
          wanted(latest.current, now, opts.current, server.current),
          (id, at) => api.setReminder(id, at),
        );
        reportCapacity.current?.(capacityExceeded ? CAPACITY_MESSAGE : null);
        if (retryableError) {
          timer.current = setTimeout(sync, 60_000);
        }
      } catch {
        // Offline or a hiccup: the next change, or the next minute, tries again.
        timer.current = setTimeout(sync, 60_000);
      } finally {
        busy.current = false;
      }
    }, 1500);
    return () => clearTimeout(timer.current);
  }, [tasks, ready, enabled, key]);
}
