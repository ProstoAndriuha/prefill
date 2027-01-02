import type { Repeat } from "./types";
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const REPEATS: { label: string; value: Repeat | null }[] = [
  { label: "Never", value: null },
  { label: "Daily", value: { every: 1, unit: "day" } },
  { label: "Weekdays", value: { every: 1, unit: "day", weekdays: true } },
  { label: "Weekly", value: { every: 1, unit: "week" } },
  { label: "Monthly", value: { every: 1, unit: "month" } },
  { label: "Yearly", value: { every: 1, unit: "year" } },
];
export const REMINDS: { label: string; value: number | null }[] = [
  { label: "None", value: null },
  { label: "At time", value: 0 },
  { label: "30 min", value: 30 },
  { label: "1 day", value: 1440 },
];
export const sameRepeat = (a: Repeat | null, b: Repeat | null) =>
  a === null || b === null ? a === b : !b.days && !b.until && a.every === b.every && a.unit === b.unit && !!a.weekdays === !!b.weekdays;
