import { newTask, type Entry, type Task } from "./types.ts";

export const DAY = "2026-12-11"; // a Friday
let n = 0;
export const task = (fields: Partial<Task>): Entry<Task> => ({ id: `t${++n}`, version: 1, data: newTask({ title: `task ${n}`, ...fields, order: n }) });
export const at = (day: string, hour = 12) => new Date(`${day}T${String(hour).padStart(2, "0")}:00:00`).getTime();
