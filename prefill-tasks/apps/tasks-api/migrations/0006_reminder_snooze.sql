-- Track the original scheduled time when a reminder is snoozed so client syncs preserve the snooze
-- until the task is completed, deleted, or explicitly rescheduled.
ALTER TABLE reminders ADD COLUMN IF NOT EXISTS snoozed_from timestamptz;
