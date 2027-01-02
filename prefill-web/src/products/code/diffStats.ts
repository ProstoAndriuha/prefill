export interface TurnChange {
  path: string;
  countsUnknown?: boolean;
  additions: number;
  deletions: number;
}

// Count only complete unified-diff hunks from successful editing tools.
export function recordedChanges(tools: { title?: string; body: string; status?: string }[]): TurnChange[] {
  const files = new Map<string, TurnChange>();
  const seen = new Set<string>();
  for (const tool of tools) {
    if (tool.status !== "ok" || !/edit|write|patch/i.test(tool.title ?? "")) continue;
    const lines = tool.body.split("\n");
    let oldPath = "";
    let newPath = "";
    let oldRemaining = 0;
    let newRemaining = 0;
    let hunk: string[] = [];
    let completeHunks: string[] = [];
    let additions = 0;
    let deletions = 0;
    let hunkAdds = 0;
    let hunkDels = 0;
    function completeHunk() {
      if (hunk.length && oldRemaining === 0 && newRemaining === 0) {
        completeHunks.push(...hunk);
        additions += hunkAdds;
        deletions += hunkDels;
      }
      hunk = [];
      hunkAdds = 0;
      hunkDels = 0;
      oldRemaining = 0;
      newRemaining = 0;
    }
    function finishFile() {
      completeHunk();
      const path = newPath === "/dev/null" ? oldPath : newPath;
      const signature = `${path}\n${completeHunks.join("\n")}`;
      if (path && completeHunks.length && !seen.has(signature)) {
        seen.add(signature);
        const file = files.get(path) ?? { path, additions: 0, deletions: 0 };
        file.additions += additions;
        file.deletions += deletions;
        files.set(path, file);
      }
      oldPath = "";
      newPath = "";
      completeHunks = [];
      additions = 0;
      deletions = 0;
    }
    function readPath(line: string) {
      return line.slice(4).split("\t")[0].replace(/^[ab]\//, "").trim();
    }
    for (const line of lines) {
      if (line.startsWith("diff --git ")) { finishFile(); continue; }
      if (line.startsWith("@@ ")) {
        completeHunk();
        const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
        if (!header || (!newPath && !oldPath)) continue;
        oldRemaining = header[2] === undefined ? 1 : Number(header[2]);
        newRemaining = header[4] === undefined ? 1 : Number(header[4]);
        hunk = [line];
        continue;
      }
      if (!hunk.length || (oldRemaining === 0 && newRemaining === 0)) {
        if (line.startsWith("--- ")) {
          if (oldPath || newPath) finishFile();
          oldPath = readPath(line);
        } else if (line.startsWith("+++ ")) newPath = readPath(line);
        continue;
      }
      if (line.startsWith("+")) { newRemaining--; hunkAdds++; }
      else if (line.startsWith("-")) { oldRemaining--; hunkDels++; }
      else if (line.startsWith(" ")) { oldRemaining--; newRemaining--; }
      else if (!line.startsWith("\\ No newline")) { hunk = []; continue; }
      if (oldRemaining < 0 || newRemaining < 0) { hunk = []; continue; }
      hunk.push(line);
    }
    finishFile();
  }
  return Array.from(files.values());
}

// The cloud runner can acknowledge an edit without returning a unified diff.
export function turnEdits(tools: {title?: string; body: string; status?: string}[]) {
  const changes = recordedChanges(tools);
  const paths = new Set(changes.map(c => c.path));
  const patches = tools.filter(tool => recordedChanges([tool]).length).map(tool => tool.body);
  for (const tool of tools) {
    if (tool.status !== "ok") continue;
    const match = tool.title === "edit_file"
      ? /^edited (.+) \((?:(?:exact|trimmed) match at line \d+|replaced \d+ occurrences)\)$/.exec(tool.body.trim())
      : tool.title === "write_file" ? /^wrote \d+ bytes \(\d+ lines\) to (.+)$/.exec(tool.body.trim()) : null;
    const path = match?.[1].replace(/^\.\//, "");
    if (!path || path.startsWith("/") || path.split("/").includes("..")) continue;
    if (paths.has(path)) {
      const change = changes.find(c => c.path === path);
      if (change) change.countsUnknown = true;
    } else {
      changes.push({path, additions: 0, deletions: 0, countsUnknown: true});
      paths.add(path);
    }
  }
  return { changes, patches };
}
