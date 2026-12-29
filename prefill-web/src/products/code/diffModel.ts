export type DiffSide = "old" | "new";
export interface DiffLine {
  kind: "context" | "add" | "del";
  text: string;
  oldLine?: number;
  newLine?: number;
}
export interface DiffHunk { header: string; lines: DiffLine[] }
export interface DiffFile { path: string; oldPath: string; additions: number; deletions: number; hunks: DiffHunk[]; raw: string }

function cleanPath(value: string) {
  const path = value.split("\t")[0].trim();
  if (path.startsWith('"') && path.endsWith('"')) {
    try { return (JSON.parse(path) as string).replace(/^[ab]\//, ""); } catch { /* retain literal */ }
  }
  return path.replace(/^[ab]\//, "");
}

export function parseDiff(text: string): DiffFile[] {
  const files: DiffFile[] = [];
  let file: DiffFile | undefined;
  let hunk: DiffHunk | undefined;
  let oldLine = 0, newLine = 0, oldRemaining = 0, newRemaining = 0;
  const lines = text.split("\n");
  function start(path = "") {
    file = { path, oldPath: path, additions: 0, deletions: 0, hunks: [], raw: "" };
    files.push(file);
    hunk = undefined;
  }
  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      const match = /^diff --git ("(?:[^"\\]|\\.)*"|a\/.*?) ("(?:[^"\\]|\\.)*"|b\/.*)$/.exec(line);
      start(match ? cleanPath(match[2]) : line.slice(11));
      if (file && match) file.oldPath = cleanPath(match[1]);
    } else if (!hunk && line.startsWith("--- ")) {
      if (!file || file.hunks.length || file.raw.includes("\n--- ")) start();
      if (file) file.oldPath = cleanPath(line.slice(4));
    } else if (!hunk && line.startsWith("+++ ")) {
      if (!file) start();
      if (file) {
        const path = cleanPath(line.slice(4));
        file.path = path === "/dev/null" ? file.oldPath : path;
      }
    }
    if (!file) continue;
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (header) {
      oldLine = Number(header[1]); newLine = Number(header[2]);
      const counts = /^@@ -(?:\d+)(?:,(\d+))? \+(?:\d+)(?:,(\d+))? @@/.exec(line);
      oldRemaining = counts?.[1] === undefined ? 1 : Number(counts[1]);
      newRemaining = counts?.[2] === undefined ? 1 : Number(counts[2]);
      hunk = { header: line, lines: [] };
      file.hunks.push(hunk);
    } else if (hunk) {
      if (line.startsWith("+")) { hunk.lines.push({ kind: "add", text: line.slice(1), newLine: newLine++ }); file.additions++; newRemaining--; }
      else if (line.startsWith("-")) { hunk.lines.push({ kind: "del", text: line.slice(1), oldLine: oldLine++ }); file.deletions++; oldRemaining--; }
      else if (line.startsWith(" ")) { hunk.lines.push({ kind: "context", text: line.slice(1), oldLine: oldLine++, newLine: newLine++ }); oldRemaining--; newRemaining--; }
      if (oldRemaining <= 0 && newRemaining <= 0) hunk = undefined;
    }
    file.raw += (file.raw ? "\n" : "") + line;
  }
  return files.filter(f => f.path && (f.hunks.length || f.raw.startsWith("diff --git ")));
}

export interface DiffPair { left?: DiffLine; right?: DiffLine }
export function pairLines(lines: DiffLine[], hideWhitespace = false): DiffPair[] {
  const pairs: DiffPair[] = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].kind === "context") { pairs.push({ left: lines[i], right: lines[i] }); i++; continue; }
    const removed: DiffLine[] = [], added: DiffLine[] = [];
    while (i < lines.length && lines[i].kind !== "context") {
      (lines[i].kind === "del" ? removed : added).push(lines[i++]);
    }
    for (let j = 0; j < Math.max(removed.length, added.length); j++) {
      const left = removed[j], right = added[j];
      if (hideWhitespace && left && right && left.text.replace(/\s/g, "") === right.text.replace(/\s/g, "")) continue;
      pairs.push({ left, right });
    }
  }
  return pairs;
}

export function changedRange(text: string, other?: string): [number, number] {
  if (other === undefined || text === other) return [0, 0];
  let start = 0, end = text.length, otherEnd = other.length;
  while (start < end && start < otherEnd && text[start] === other[start]) start++;
  while (end > start && otherEnd > start && text[end - 1] === other[otherEnd - 1]) { end--; otherEnd--; }
  return [start, end];
}
