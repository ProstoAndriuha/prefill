import { parseDay } from "./dates";
import type { Entry, Task } from "./types";


export type CalendarMode = "day" | "week" | "month";

export const HOUR = 48;

export const SNAP = 15;

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

export const toTime = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

export const snap = (min: number) => Math.round(min / SNAP) * SNAP;

export const blockLength = (t: Task) => Math.max(SNAP, t.estimate ?? 30);

export function rangeTitle(mode: CalendarMode, days: string[], anchor: string): string {
  const a = parseDay(days[0]);
  const b = parseDay(days[days.length - 1]);
  if (mode === "month") {
    const d = parseDay(anchor);
    return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  }
  if (mode === "day") return `${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][a.getDay()]} ${a.getDate()} ${MONTHS[a.getMonth()]}`;
  return a.getMonth() === b.getMonth() ? `${a.getDate()} to ${b.getDate()} ${MONTHS[b.getMonth()]}` : `${a.getDate()} ${MONTHS[a.getMonth()]} to ${b.getDate()} ${MONTHS[b.getMonth()]}`;
}

export type Cluster = { start: number; end: number; ids: string[]; lanes: number };

export function arrange(tasks: Entry<Task>[]): { lanes: Map<string, { lane: number; of: number }>; clusters: Cluster[]; stacked: Set<string> } {
  const out = new Map<string, { lane: number; of: number }>();
  const clusters: Cluster[] = [];
  const stacked = new Set<string>();
  const sorted = [...tasks].sort((a, b) => toMin(a.data.time!) - toMin(b.data.time!) || blockLength(b.data) - blockLength(a.data));
  let group: { id: string; start: number; end: number; lane: number }[] = [];
  let groupEnd = -1;
  const close = () => {
    if (!group.length) return;
    const lanes = Math.max(1, ...group.map((g) => g.lane + 1));
    for (const g of group) out.set(g.id, { lane: g.lane, of: lanes });
    const start = Math.min(...group.map((g) => g.start));
    const end = Math.max(...group.map((g) => g.end));
    clusters.push({ start, end, ids: group.map((g) => g.id), lanes });
    if (lanes > 1) for (const g of group) stacked.add(g.id);
    group = [];
  };
  for (const t of sorted) {
    const start = toMin(t.data.time!);
    const end = start + blockLength(t.data);
    if (start >= groupEnd) close();
    const taken = new Set(group.filter((g) => g.end > start).map((g) => g.lane));
    let lane = 0;
    while (taken.has(lane)) lane++;
    group.push({ id: t.id, start, end, lane });
    groupEnd = Math.max(groupEnd, end);
  }
  close();
  return { lanes: out, clusters, stacked };
}

export type Drag = {
  kind: "move" | "resize";
  id: string;
  /** Minutes between the block's start and where it was grabbed. */
  grab: number;
  startY: number;
  est: number;
  x: number;
  y: number;
  target: { day: string; min: number | null } | null;
};
