export const reviewPrefix = "Review the current workspace changes against the base branch.";
export function reviewPrompt(focus: string[]) {
  return [reviewPrefix, "Inspect only. Do not edit files.", "Focus on " + focus.join(", ") + ".",
    "Report only concrete, actionable issues in changed code. Use one line per finding, with a repository-relative path and new source line number, exactly like this:",
    "[High] src/file.ts:42 — Describe the failure, impact and proposed fix.",
    "Severity must be High, Medium or Low. If none, reply exactly: No findings."].join("\n");
}

export function parseFindings(text: string) {
  return text.split("\n").flatMap(row => {
    const match = /^\s*(?:[-*]\s*)?\[(High|Medium|Low)\]\s+(.+?):(\d+)\s+[-–—]\s+(.+)$/i.exec(row.replaceAll("**", "").replaceAll("`", ""));
    if (!match || Number(match[3]) < 1) return [];
    const [, severity, path, line, body] = match;
    return [{ severity, path, line: Number(line), body, id: JSON.stringify([path, line, body]) }];
  });
}

export function reviewHistory(items: {kind: string; body: string}[]) {
  let waiting = false;
  const reports: string[] = [];
  for (const item of items) {
    if (item.kind === "user") waiting = item.body.startsWith(reviewPrefix);
    else if (waiting && item.kind === "assistant") {
      reports.push(item.body);
      waiting = false;
    } else if (item.kind === "status") waiting = false;
  }
  return { waiting, reports };
}
