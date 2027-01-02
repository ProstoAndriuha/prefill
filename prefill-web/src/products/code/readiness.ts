const prefix = "Run pre-merge checks for workspace snapshot ";

export function checksPrompt(snapshot: string) {
  return [
    prefix + snapshot,
    "Inspect the project instructions and run the relevant local build, test, lint and typecheck commands. Do not edit source files, deploy, publish or access production.",
    "Report each result on its own line using Build, Tests, Lint or Types followed by passed, failed or skipped, then a dash and the exact command or reason. Example: Tests passed - pnpm test",
    "Only report passed after seeing a successful exit. Include failure details below the results.",
  ].join("\n");
}

type Entry = { kind: string; body: string; status?: string; title?: string };
export function checkResults(items: Entry[], snapshot: string) {
  const results = new Map<string, { status: string; evidence: string }>();
  let start = items.length - 1;
  const prompt = checksPrompt(snapshot);
  while (start >= 0 && (items[start].kind !== "user" || items[start].body !== prompt)) start--;
  if (start < 0) return results;
  let ranCommand = false;
  for (const item of items.slice(start + 1)) {
    if (item.kind === "user" || item.kind === "status") break;
    if (item.kind === "tool" && /shell|bash|exec|command|terminal/i.test(item.title ?? "") && item.status === "ok") ranCommand = true;
    if (item.kind !== "assistant") continue;
    for (const line of item.body.split("\n")) {
      const match = /^(Build|Tests|Lint|Types) (passed|failed|skipped) [-–—] (.+)$/.exec(line.trim());
      if (match && (ranCommand || match[2] !== "passed")) results.set(match[1], { status: match[2], evidence: match[3] });
    }
    break;
  }
  return results;
}
