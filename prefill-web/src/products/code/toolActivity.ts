const categories = [
  { pattern: /grep|search|find|glob/, label: "search", plural: "searches", action: "Searching", icon: "search" },
  { pattern: /read|list|view|open/, label: "read", plural: "reads", action: "Reading", icon: "book" },
  { pattern: /edit|write|patch|replace/, label: "edit", plural: "edits", action: "Editing", icon: "edit" },
  { pattern: /shell|bash|exec|command|terminal/, label: "command", plural: "commands", action: "Running command", icon: "terminal" },
  { pattern: /.*/, label: "tool call", plural: "tool calls", action: "Running tool", icon: "spark" },
] as const;

export function toolCategory(name = "") {
  return categories.find(category => category.pattern.test(name.toLowerCase()))!;
}

export function activitySummary(items: { title?: string }[]) {
  const counts = new Map<ReturnType<typeof toolCategory>, number>();
  for (const item of items) {
    const category = toolCategory(item.title);
    counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  return Array.from(counts, ([category, count]) =>
    count + " " + (count === 1 ? category.label : category.plural)).join(" · ");
}

export function workedFor(ms?: number) {
  if (!ms || !Number.isFinite(ms) || ms < 0) return undefined;
  const seconds = Math.max(1, Math.round(ms / 1000));
  const parts = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((unit, i) => unit ? unit + ["h", "m", "s"][i] : "").filter(Boolean);
  return "Worked for " + parts.join(" ");
}

export function toolLabel(name: string = "Tool", running = false) {
  const tool = name.toLowerCase();
  if (/^(read|read_file)$/.test(tool)) return running ? "Reading file" : "Read file";
  if (/^(grep|glob|search|find|search_files)$/.test(tool)) return running ? "Searching files" : "Searched files";
  if (/^(ls|list|list_dir|list_files)$/.test(tool)) return running ? "Listing files" : "Listed files";
  if (/^(bash|shell|exec_command|run_command)$/.test(tool)) return running ? "Running command" : "Ran command";
  if (/^(edit|edit_file|write|write_file|apply_patch)$/.test(tool)) return running ? "Editing files" : "Edited files";
  return name.replaceAll("_", " ");
}
