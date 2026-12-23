import type { Item } from "../storage";
export type Point = [number, number];
export type Segment = {
  page: number;
  start: number;
  end: number;
  quote: string;
  before?: string;
  after?: string;
  cfi?: string;
  endCfi?: string;
};
export type Mark = {
  id: string;
  page: number;
  kind: string;
  color: string;
  quote?: string;
  note?: string;
  tags?: string;
  sketch?: { line: Point[]; color: string }[];
  segments?: Segment[];
  points?: Point[];
  width?: number;
  updated: number;
  deleted?: boolean;
  review?: boolean;
};
export type Reading = {
  type: "reading";
  file: string;
  title?: string;
  author?: string;
  cover?: string;
  hidden?: boolean;
  finished?: boolean;
  collections?: string;
  page: number;
  offset: number;
  character?: number;
  total: number;
  opened: number;
  marks: Mark[];
  revision?: string;
  catalogId?: string;
};
export type RecordRow = { id: string; version: number; data: Reading };
export const bookKey = (i: Item) => i.source + "/" + i.id;
export const format = (i: Item) =>
  i.data.type !== "file"
    ? ""
    : /\.epub$/i.test(i.data.name) || i.data.mime === "application/epub+zip"
      ? "EPUB"
      : /\.pdf$/i.test(i.data.name) || i.data.mime === "application/pdf"
        ? "PDF"
        : "";
export const initial = (file: string): Reading => ({ type: "reading", file, page: 0, offset: 0, total: 0, opened: 0, marks: [] });
export const title = (item: Item, b?: Reading) => b?.title || item.data.name.replace(/\.(epub|pdf)$/i, "");
export const tags = (s?: string) =>
  s
    ?.split(",")
    .map((v) => v.trim())
    .filter(Boolean) || [];
export const progress = (b: Reading) =>
  b.finished ? 100 : b.total ? Math.min(99, Math.round((100 * (b.page + b.offset)) / b.total)) : 0;
export const colors = {
  Yellow: "#ffe066",
  Green: "#8ce99a",
  Blue: "#74c0fc",
  Rose: "#ffa8a8",
  Lilac: "#d0bfff",
  Ink: "#29292e",
  Red: "#cb3838",
};
export function merge(remote: Reading, local: Reading, base: Reading) {
  const result = { ...remote };
  for (const key of Object.keys(local) as (keyof Reading)[]) {
    if (key !== "marks" && local[key] !== base[key]) Object.assign(result, { [key]: local[key] });
  }
  const marks = new Map(remote.marks.map((m) => [m.id, m]));
  for (const m of local.marks) {
    const other = marks.get(m.id),
      old = base.marks.find((x) => x.id === m.id);
    if (old?.updated === m.updated) continue;
    if (other && other.updated !== old?.updated && JSON.stringify(other) !== JSON.stringify(m)) {
      const copy = m.deleted ? other : m;
      if (!copy.deleted) {
        const id = crypto.randomUUID();
        marks.set(id, { ...copy, id, review: true });
      }
      if (!m.deleted) continue;
    }
    marks.set(m.id, m);
  }
  return { ...result, marks: [...marks.values()] };
}
export function locate(text: string, s: Segment) {
  if (text.slice(s.start, s.end) === s.quote) return s.start;
  const n = text.indexOf(s.quote);
  return n >= 0 && n === text.lastIndexOf(s.quote) ? n : -1;
}

export function readingOrder(a: Mark, b: Mark) {
  return (
    a.page - b.page ||
    (a.segments?.[0]?.start ?? a.points?.[0]?.[1] ?? 0) - (b.segments?.[0]?.start ?? b.points?.[0]?.[1] ?? 0) ||
    a.id.localeCompare(b.id)
  );
}
export function noteNumbers(marks: Mark[]) {
  const numbered = marks.filter((m) => !m.deleted && !m.review && m.note && m.segments?.length).sort(readingOrder);
  return new Map(numbered.map((m, n) => [m.id, n + 1]));
}
