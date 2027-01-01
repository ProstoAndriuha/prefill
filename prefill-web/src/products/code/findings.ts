export const reviewPrefix = "Review the current workspace changes against the base branch.";
export const verificationPrefix = "Independently verify the following review fixes.";
export type Severity = "High" | "Medium" | "Low";
export type FindingStatus = "Open" | "Fixing" | "Pending verification" | "Verified" | "Resolved" | "Dismissed" | "Outdated";
export interface Finding {
  id: string; severity: Severity; path: string; line: number; body: string;
  category: string; title?: string; evidence?: string; suggestion?: string; diff?: string;
}
export interface FindingRecord { finding: Finding; status: FindingStatus; fingerprint?: string; scope?: string; focus?: string[]; history: {status: FindingStatus; at: string}[] }
export const reviewPresets: Record<string, string[]> = {
  Quick: ["Correctness", "Tests"], Deep: ["Correctness", "Security", "Performance", "Tests", "Frontend"],
  Security: ["Security"], Frontend: ["Frontend", "Accessibility"], Performance: ["Performance"], "Pre-merge": ["Correctness", "Security", "Tests", "Performance"]
};
export function reviewRequestId() {
  return globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);
}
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
export function reviewPrompt(focus: string[], fingerprint?: string, scope?: string) {
  return [reviewPrefix, "Inspect only. Do not edit files.", "Focus on " + focus.join(", ") + ".",
    ...(scope ? ["Review scope: " + scope] : []),
    'Report concrete actionable issues in changed code as JSON: {"summary":"Behavior, changes, and risks","findings":[{"severity":"High|Medium|Low","category":"Correctness","path":"src/file.ts","line":42,"title":"Short title","body":"Failure and impact","evidence":"Relevant code or reasoning","suggestion":"Proposed fix","diff":"Optional suggested unified diff"}]}.',
    'Use repository-relative paths and positive new source line numbers. Return {"findings":[]} if none. Legacy format is [High] src/file.ts:42 — Describe the failure, impact and proposed fix.',
    ...(fingerprint ? [`Review snapshot: ${fingerprint}`] : []),
    "Review request: " + reviewRequestId()].join("\n");
}
function normalized(s: string) { return s.toLowerCase().replace(/\s+/g, " ").trim(); }
// Line numbers are deliberately excluded so moving code does not reset triage.
export function findingId(path: string, body: string, category = "") {
  return JSON.stringify([path.replace(/^\.\//, ""), normalized(category), normalized(body)]);
}
function validPath(path: string) { return !!path && !/^(?:\/|[a-z]:|\.\.(?:\/|$))/i.test(path) && !path.split("/").includes("..") && !/[\r\n]/.test(path); }
function jsonObject(text: string): unknown {
  const fenced = /\`\`\`(?:json)?\s*([\s\S]*?)\`\`\`/i.exec(text);
  try { return JSON.parse(fenced?.[1] ?? text.trim()); } catch { return undefined; }
}
export function parseFindings(text: string): Finding[] {
  const obj = jsonObject(text);
  if (obj && typeof obj === "object" && "findings" in obj && Array.isArray(obj.findings)) {
    return obj.findings.flatMap((v: unknown): Finding[] => {
      if (!v || typeof v !== "object") return [];
      const r = v as Record<string, unknown>;
      if (typeof r.severity !== "string" || !/^(High|Medium|Low)$/i.test(r.severity) ||
        typeof r.path !== "string" || !validPath(r.path) || !Number.isSafeInteger(r.line) || (r.line as number) < 1 ||
        typeof r.body !== "string" || !r.body.trim() || typeof r.category !== "string" || !r.category.trim()) return [];
      const severity = (r.severity[0].toUpperCase() + r.severity.slice(1).toLowerCase()) as Severity;
      const path = r.path.replace(/^\.\//, ""), body = r.body.trim(), category = r.category.trim();
      const extra = (key: string) => typeof r[key] === "string" ? (r[key] as string).trim() || undefined : undefined;
      return [{ id: findingId(path, body, category), severity, path, line: r.line as number, body, category,
        title: extra("title"), evidence: extra("evidence"), suggestion: extra("suggestion"), diff: extra("diff") }];
    }).filter((f, i, all) => all.findIndex(g => g.id === f.id) === i);
  }
  return text.split("\n").flatMap(row => {
    const match = /^\s*(?:[-*]\s*)?\[(High|Medium|Low)\]\s+(.+?):(\d+)\s+[-–—]\s+(.+)$/i.exec(row.replaceAll("**", "").replaceAll("`", ""));
    if (!match || !validPath(match[2]) || !Number.isSafeInteger(Number(match[3])) || Number(match[3]) < 1) return [];
    const [, raw, path, line, body] = match;
    const severity = (raw[0].toUpperCase() + raw.slice(1).toLowerCase()) as Severity;
    return [{ severity, path, line: Number(line), body, category: "General", id: findingId(path, body, "General") }];
  }).filter((f, i, all) => all.findIndex(g => g.id === f.id) === i);
}
export function reviewSummary(text: string): string | undefined {
  const obj = jsonObject(text);
  return obj && typeof obj === "object" && "summary" in obj && typeof obj.summary === "string" ? obj.summary.trim() || undefined : undefined;
}
export function validReview(text: string): boolean {
  const obj = jsonObject(text);
  if (obj && typeof obj === "object" && "findings" in obj && Array.isArray(obj.findings)) {
    return obj.findings.every(f => parseFindings(JSON.stringify({findings: [f]})).length === 1);
  }
  return text.trim() === "No findings." || parseFindings(text).length > 0;
}
export function reviewRecords(items: {kind: string; body: string}[]) {
  let waiting = false;
  let fingerprint: string | undefined;
  let scope: string | undefined;
  let request: string | undefined;
  let focus: string[] | undefined;
  const reports: { body: string; fingerprint?: string; scope?: string; request?: string; focus?: string[] }[] = [];
  for (const item of items) {
    if (item.kind === "user") {
      waiting = item.body.startsWith(reviewPrefix);
      fingerprint = waiting ? /^Review snapshot: ([a-f0-9]+-[a-f0-9]+-[a-f0-9]+)$/m.exec(item.body)?.[1] : undefined;
      scope = waiting ? /^Review scope: (.+)$/m.exec(item.body)?.[1] : undefined;
      request = waiting ? /^Review request: ([\w-]+)$/m.exec(item.body)?.[1] : undefined;
      const focusLine = waiting ? /^Focus on (.+)\.$/m.exec(item.body)?.[1] : undefined;
      focus = focusLine?.split(", ").filter(Boolean);
    } else if (waiting && item.kind === "assistant") {
      reports.push({ body: item.body, fingerprint, ...(scope ? {scope} : {}), ...(request ? {request} : {}), ...(focus ? {focus} : {}) });
      waiting = false;
    } else if (item.kind === "status") waiting = false;
  }
  return { waiting, reports };
}
export function reviewHistory(items: {kind: string; body: string}[]) {
  const { waiting, reports } = reviewRecords(items);
  return { waiting, reports: reports.map(report => report.body) };
}
export function transition(record: FindingRecord, status: FindingStatus, at = new Date().toISOString()): FindingRecord {
  return record.status === status ? record : { ...record, status, history: [...record.history, { status, at }] };
}
export function reconcileFindings(records: FindingRecord[], findings: Finding[], fingerprint?: string, scope?: string, focus?: string[]): FindingRecord[] {
  const incoming = new Map(findings.map(f => [f.id, f]));
  const updated = records.map(r => {
    const f = incoming.get(r.finding.id);
    if (!f) {
      const sameFocus = focus && r.focus && focus.length === r.focus.length && focus.every(c => r.focus!.some(p => normalized(p) === normalized(c)));
      const covered = focus?.some(c => normalized(c) === normalized(r.finding.category));
      return r.status === "Open" && r.scope === scope && (covered || sameFocus) ? transition(r, "Outdated") : r;
    }
    incoming.delete(f.id);
    const next = { ...r, finding: f, fingerprint, scope, focus };
    return ["Outdated", "Verified", "Resolved"].includes(r.status) ? transition(next, "Open") : next;
  });
  for (const f of incoming.values()) updated.push({ finding: f, status: "Open", fingerprint, scope, focus, history: [{status: "Open", at: new Date().toISOString()}] });
  return updated;
}
export function verificationPrompt(records: FindingRecord[], request?: string) {
  return [verificationPrefix, "Inspect the current code independently. Do not edit files.",
    'Return JSON {"verifications":[{"id":"exact finding id","passed":true,"evidence":"specific verification evidence"}]}. Mark passed only when the issue is demonstrably fixed.',
    JSON.stringify(records.map(r => r.finding)), ...(request ? ["Verification request: " + request] : [])].join("\n");
}
export function verificationResults(items: {kind: string; body: string}[], request?: string): {id: string; passed: boolean; evidence: string}[] {
  let waiting = false;
  const results: {id: string; passed: boolean; evidence: string}[] = [];
  for (const item of items) {
    if (item.kind === "user") waiting = item.body.startsWith(verificationPrefix) && (!request || item.body.split("\n").includes("Verification request: " + request));
    else if (waiting && item.kind === "assistant") {
      const obj = jsonObject(item.body) as {verifications?: unknown} | undefined;
      if (Array.isArray(obj?.verifications)) for (const v of obj.verifications) {
        if (v && typeof v.id === "string" && typeof v.passed === "boolean" && typeof v.evidence === "string" && v.evidence.trim()) results.push(v);
      }
      waiting = false;
    } else if (item.kind === "status") waiting = false;
  }
  return results;
}
