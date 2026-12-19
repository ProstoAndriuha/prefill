export type Cells = Record<string, string>;
export type Tab = { name: string; cells: Cells };
export function col(n: number): string {
  return (n >= 26 ? col(Math.floor(n / 26) - 1) : "") + String.fromCharCode(65 + (n % 26));
}
export function position(key: string) {
  const m = /^\$?([A-Z]+)\$?([1-9]\d*)$/.exec(key);
  if (!m) throw Error("#REF!");
  const x = [...m[1]].reduce((n, c) => 26 * n + c.charCodeAt(0) - 64, 0) - 1,
    y = Number(m[2]) - 1;
  if (x >= 16384 || y >= 1048576) throw Error("#REF!");
  return [x, y];
}
export function parseCSV(text: string, sep = ",") {
  const rows: string[][] = [[]];
  let field = "",
    quoted = false;
  text = text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/\n$/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"' && quoted && text[i + 1] === '"') {
      field += c;
      i++;
    } else if (c === '"' && (quoted || !field)) quoted = !quoted;
    else if (!quoted && (c === sep || c === "\n")) {
      rows.at(-1)!.push(field);
      field = "";
      if (c === "\n") rows.push([]);
    } else field += c;
  }
  if (quoted) throw Error("Unclosed quotation mark");
  rows.at(-1)!.push(field);
  return rows;
}
export function insert(cells: Cells, rows: string[][], x = 0, y = 0) {
  const out = { ...cells };
  rows.forEach((row, i) =>
    row.forEach((v, j) => {
      if (x + j >= 16384 || y + i >= 1048576) throw Error("This range exceeds the sheet limits");
      const k = col(x + j) + (i + y + 1);
      if (v) out[k] = v;
      else delete out[k];
    }),
  );
  return out;
}
export function extent(cells: Cells) {
  let w = 1,
    h = 1;
  for (const k in cells) {
    const [x, y] = position(k);
    w = Math.max(w, x + 1);
    h = Math.max(h, y + 1);
  }
  return [w, h];
}
export function csv(cells: Cells) {
  const [w, h] = extent(cells);
  if (w * h > 3000000) throw Error("Range too large to export");
  return Array.from({ length: h }, (_, i) =>
    Array.from({ length: w }, (_, j) => {
      let s = cells[col(j) + (i + 1)] ?? "";
      if (/^\s*[=+@-]/.test(s) && !Number.isFinite(Number(s))) s = "'" + s;
      return '"' + s.replaceAll('"', '""') + '"';
    }).join(","),
  ).join("\r\n");
}

/** A bounded selection sample is only enough for statistics if it covers the entire range. */
export function selectionSummary(cells: { value: number | null }[], selectedCount: number) {
  if (cells.length < selectedCount) return "too-large";
  const numbers = cells.map((cell) => cell.value).filter((v): v is number => v !== null);
  if (!numbers.length) return null;
  const sum = numbers.reduce((a, b) => a + b, 0);
  const count = numbers.length;
  const min = Math.min(...numbers);
  const max = Math.max(...numbers);
  numbers.sort((a, b) => a - b);
  const middle = Math.floor(count / 2);
  let median = numbers[middle];
  if (count % 2 === 0) {
    const lower = numbers[middle - 1];
    const pairSum = lower + median;
    median = Number.isFinite(pairSum) ? pairSum / 2 : lower / 2 + median / 2;
  }
  return { sum, avg: sum / count, count, min, max, median };
}
