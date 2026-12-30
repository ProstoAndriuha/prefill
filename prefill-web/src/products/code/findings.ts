export const reviewPrefix = "Review the current workspace changes against the base branch.";
// A compact fingerprint ties a report to the exact diff the reviewer inspected.
export function reviewFingerprint(diff: string) {
  let a = 2166136261, b = 5381;
  for (let i = 0; i < diff.length; i++) {
    const c = diff.charCodeAt(i);
    a = Math.imul(a ^ c, 16777619);
    b = Math.imul(b, 33) ^ c;
  }
  return `${diff.length.toString(16)}-${(a >>> 0).toString(16)}-${(b >>> 0).toString(16)}`;
}

export function reviewPrompt(focus: string[], fingerprint?: string) {
  return [reviewPrefix, "Inspect only. Do not edit files.", "Focus on " + focus.join(", ") + ".",
    "Report only concrete, actionable issues in changed code. Use one line per finding, with a repository-relative path and new source line number, exactly like this:",
    "[High] src/file.ts:42 — Describe the failure, impact and proposed fix.",
    "Severity must be High, Medium or Low. If none, reply exactly: No findings.",
    ...(fingerprint ? [`Review snapshot: ${fingerprint}`] : [])].join("\n");
}

export function parseFindings(text: string) {
  return text.split("\n").flatMap(row => {
    const match = /^\s*(?:[-*]\s*)?\[(High|Medium|Low)\]\s+(.+?):(\d+)\s+[-–—]\s+(.+)$/i.exec(row.replaceAll("**", "").replaceAll("`", ""));
    if (!match || Number(match[3]) < 1) return [];
    const [, severity, path, line, body] = match;
    return [{ severity, path, line: Number(line), body, id: JSON.stringify([path, line, body]) }];
  });
}

export function reviewRecords(items: {kind: string; body: string}[]) {
  let waiting = false;
  let fingerprint: string | undefined;
  const reports: { body: string; fingerprint?: string }[] = [];
  for (const item of items) {
    if (item.kind === "user") {
      waiting = item.body.startsWith(reviewPrefix);
      fingerprint = waiting ? /^Review snapshot: ([a-f0-9]+-[a-f0-9]+-[a-f0-9]+)$/m.exec(item.body)?.[1] : undefined;
    }
    else if (waiting && item.kind === "assistant") {
      reports.push({ body: item.body, fingerprint });
      waiting = false;
    } else if (item.kind === "status") waiting = false;
  }
  return { waiting, reports };
}

export function reviewHistory(items: {kind: string; body: string}[]) {
  const { waiting, reports } = reviewRecords(items);
  return { waiting, reports: reports.map(report => report.body) };
}
