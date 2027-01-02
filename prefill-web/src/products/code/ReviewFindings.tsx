import { CodeIcon } from "./CodeIcon";
import { useEffect, useMemo, useRef, useState } from "react";
import { parseFindings, reviewFingerprint, reviewRecords, reviewPrompt, reviewPresets, reviewSummary, reviewRequestId, validReview, reconcileFindings, transition, verificationPrompt, verificationResults } from "./findings";
import type { FindingRecord, FindingStatus } from "./findings";
import type { DiffAnchor } from "./DiffViewer";
import type { GitDiffResult } from "./api";
import { parseDiff } from "./diffModel";
import "./findings.css";

type Saved = { records: FindingRecord[]; applied?: string[]; fixRequest?: {token: string; ids: string[]}; verifyRequest?: {token: string; ids: string[]}; evidence?: Record<string, string> };
const storageKey = (thread: string) => "prefill-code-findings-v1:" + thread;
function load(thread: string): Saved {
  if (typeof window !== "undefined" && thread) {
    try {
      const data = JSON.parse(window.localStorage.getItem(storageKey(thread)) ?? "null");
      if (data && Array.isArray(data.records)) return data;
    } catch { /* Storage can be unavailable. */ }
  }
  return { records: [] };
}
const options = ["Correctness", "Security", "Performance", "Tests", "Frontend", "Accessibility"];
export function useFindings(thread: string, items: {kind:string; body:string}[], diff: GitDiffResult | null, send: (prompt:string)=>Promise<boolean>, busy:boolean, loading:boolean, refresh: () => void) {
  const [focus, setFocus] = useState(options.slice(0, 2));
  const [scope, setScope] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [filters, setFilters] = useState({severity: "All", category: "All", status: "All", file: "All"});
  const [state, setState] = useState<{thread: string; saved: Saved}>(() => ({thread, saved: load(thread)}));
  const activeThread = useRef(thread);
  activeThread.current = thread;
  const autoSending = useRef<string | undefined>(undefined);
  const saved = state.thread === thread ? state.saved : load(thread);
  useEffect(() => {
    if (state.thread !== thread) {
      setState({thread, saved: load(thread)});
      setSelected([]);
      setFilters({severity: "All", category: "All", status: "All", file: "All"});
    }
  }, [thread, state.thread]);
  useEffect(() => {
    if (state.thread !== thread || !thread) return;
    try { window.localStorage.setItem(storageKey(thread), JSON.stringify(state.saved)); } catch { /* Storage can be unavailable. */ }
  }, [thread, state]);
  const { waiting, reports } = useMemo(() => reviewRecords(items), [items]);
  const reportKeys = reports.map(r => r.request ?? reviewFingerprint(JSON.stringify([r.fingerprint, r.scope, r.body])));
  const applied = saved.applied ?? [];
  const lastApplied = reportKeys.reduce((last, key, i) => applied.includes(key) ? i : last, -1);
  function update(fn: (s: Saved) => Saved) {
    if (activeThread.current !== thread) return;
    setState(prev => ({thread, saved: {...fn(prev.thread === thread ? prev.saved : load(thread)), applied: [...new Set([...(prev.thread === thread ? prev.saved.applied ?? [] : []), ...reportKeys])]}}));
  }
  const report = reports.at(-1);
  const latest = report?.body;
  const fingerprint = useMemo(() => diff ? reviewFingerprint(diff.diff) : undefined, [diff]);
  const reviewed = !!report?.fingerprint && report.fingerprint === fingerprint && validReview(report.body) && !busy && !loading;
  const needsReview = !!report && !!diff && !busy && !loading && !reviewed;
  // Replay reports in order, keeping triage from local storage across line shifts.
  const records = reports.slice(lastApplied + 1).filter(r => validReview(r.body)).reduce((acc, r) => reconcileFindings(acc, parseFindings(r.body), r.fingerprint, r.scope, r.focus), saved.records);
  const anchors = useMemo(() => {
    const lines = new Map<string, Set<number>>();
    if (diff && records.length) for (const file of parseDiff(diff.diff)) {
      const numbers = new Set<number>();
      for (const hunk of file.hunks) for (const line of hunk.lines) {
        if (line.newLine !== undefined) numbers.add(line.newLine);
      }
      lines.set(file.path, numbers);
    }
    return lines;
  }, [diff, records.length]);
  function anchored(r: FindingRecord) {
    return reviewed && r.fingerprint === fingerprint && !!anchors.get(r.finding.path)?.has(r.finding.line);
  }
  function status(r: FindingRecord): FindingStatus {
    if (r.status === "Open" && !anchored(r)) return "Outdated";
    return r.status;
  }
  const current = records.map(r => ({...r, status: status(r)}));
  const open = current.filter(r => ["Open", "Fixing", "Pending verification", "Verified"].includes(r.status));
  const byFile: Record<string, number> = {};
  for (const r of open) byFile[r.finding.path] = (byFile[r.finding.path] ?? 0) + 1;
  useEffect(() => {
    if (busy || loading || !thread || !reports.length || lastApplied === reports.length - 1) return;
    update(s => ({...s, records}));
  }, [busy, loading, thread, items, lastApplied, state.thread]);
  useEffect(() => {
    if (busy || loading) return;
    function responseFor(marker: string) {
      const index = items.findIndex(i => i.kind === "user" && i.body.split("\n").includes(marker));
      if (index < 0) return undefined;
      for (const item of items.slice(index + 1)) {
        if (item.kind === "user") return undefined;
        if (item.kind === "assistant" || item.kind === "status") return item.kind;
      }
      return undefined;
    }
    if (saved.verifyRequest && responseFor("Verification request: " + saved.verifyRequest.token)) {
      const req = saved.verifyRequest;
      const results = verificationResults(items, req.token).filter(v => req.ids.includes(v.id));
      update(s => ({...s, verifyRequest: undefined, evidence: {...s.evidence, ...Object.fromEntries(results.map(v => [v.id, v.evidence]))},
        records: records.map(r => {
          const result = results.find(v => v.id === r.finding.id);
          return result && r.status === "Pending verification" ? transition(r, result.passed ? "Verified" : "Open") : r;
        })}));
    }
    if (saved.fixRequest) {
      const req = saved.fixRequest;
      const response = responseFor("Review fix request: " + req.token);
      if (!response || autoSending.current === req.token) return;
      autoSending.current = req.token;
      const pendingRecords = records.map(r => req.ids.includes(r.finding.id) && r.status === "Fixing" ? transition(r, "Pending verification") : r);
      const list = pendingRecords.filter(r => req.ids.includes(r.finding.id) && r.status === "Pending verification");
      update(s => ({...s, fixRequest: undefined, records: pendingRecords}));
      if (response === "assistant" && list.length) {
        const token = reviewRequestId();
        void send(verificationPrompt(list, token)).then(ok => {
          if (ok) update(s => ({...s, verifyRequest: {token, ids: list.map(r => r.finding.id)}}));
        });
      }
    }
  }, [busy, loading, items, thread, saved.fixRequest, saved.verifyRequest]);
  function change(list: FindingRecord[], next: FindingStatus) {
    const ids = new Set(list.map(r => r.finding.id));
    update(s => ({...s, records: records.map(r => ids.has(r.finding.id) ? transition(r, next) : r)}));
    setSelected([]);
  }
  function fix(list: FindingRecord[]) {
    if (!list.length) return;
    const token = reviewRequestId();
    const prompt = "Fix the following review findings. Verify each against the current code before editing. Run relevant tests when possible.\n" +
      JSON.stringify(list.map(r => r.finding)) + "\nReview fix request: " + token;
    const ids = list.map(r => r.finding.id);
    void send(prompt).then(ok => {
      if (ok) {
        update(s => ({...s, records: records.map(r => ids.includes(r.finding.id) ? transition(r, "Fixing") : r), fixRequest: {token, ids}}));
        setSelected([]);
      }
    });
  }
  function verify(list: FindingRecord[]) {
    if (!list.length) return;
    const token = reviewRequestId();
    void send(verificationPrompt(list, token)).then(ok => {
      if (ok) update(s => ({...s, records, verifyRequest: {token, ids: list.map(r => r.finding.id)}}));
    });
  }
  function explain(r: FindingRecord) {
    void send("Explain without editing the following review finding.\n" + JSON.stringify(r.finding));
  }
  const selectedRecords = current.filter(r => selected.includes(r.finding.id));
  const fixable = selectedRecords.filter(r => r.status === "Open");
  const pending = selectedRecords.filter(r => r.status === "Pending verification");
  const resolvable = selectedRecords.filter(r => r.status === "Verified");
  const visible = current.filter(r => (filters.severity === "All" || filters.severity === r.finding.severity) &&
    (filters.category === "All" || filters.category === r.finding.category) &&
    (filters.status === "All" || filters.status === r.status) && (filters.file === "All" || filters.file === r.finding.path));
  function card(r: FindingRecord, inline = false) {
    const f = r.finding, active = anchored(r), id = f.id;
    return <article className="code-finding" data-severity={f.severity.toLowerCase()} key={id}>
      <div className="code-row">
        {!inline && <input type="checkbox" aria-label={"Select " + f.path + ":" + f.line} checked={selected.includes(id)} onChange={() => setSelected(s => s.includes(id) ? s.filter(i => i !== id) : [...s,id])} />}
        <strong className="code-severity">{f.severity}</strong><small>{f.category} · {r.status}</small>
        {!inline && <button type="button" className="code-turn-action code-finding-location" disabled={!active} onClick={() => window.dispatchEvent(new CustomEvent("code:review-file", {detail:f}))}>{f.path}:{f.line}</button>}
      </div>
      {f.title && <strong>{f.title}</strong>}
      <p>{f.body}</p>
      {f.evidence && <p><b>Evidence</b> {f.evidence}</p>}
      {f.suggestion && <p><b>Suggested fix</b> {f.suggestion}</p>}
      {f.diff && <pre className="code-finding-diff">{f.diff}</pre>}
      {saved.evidence?.[id] && <p><b>Verification</b> {saved.evidence[id]}</p>}
      <div className="code-row">
        <button className="code-btn" disabled={busy || loading || !active || r.status !== "Open"} onClick={() => fix([r])}>Fix with agent</button>
        <button className="code-turn-action" disabled={busy || loading || !active} onClick={() => explain(r)}>Explain</button>
        {r.status === "Pending verification" && <button className="code-btn" disabled={busy || loading} onClick={() => verify([r])}>Verify independently</button>}
        {r.status === "Verified" && <button className="code-btn" onClick={() => change([r], "Resolved")}>Resolve</button>}
        {r.status === "Dismissed" || r.status === "Resolved" ? <button className="code-turn-action" onClick={() => change([r], "Open")}>Reopen</button> :
          <button className="code-turn-action" onClick={() => change([r], "Dismissed")}>Dismiss</button>}
      </div>
      {!inline && r.history.length > 1 && <details><summary>History</summary>{r.history.map((h, i) => <small key={i}>{h.status} · {h.at}</small>)}</details>}
    </article>;
  }
  const categories = [...new Set(records.map(r => r.finding.category))].sort();
  const paths = [...new Set(records.map(r => r.finding.path))].sort();
  return {
    keys: reviewed ? current.filter(r => anchored(r) && r.status === "Open").map(r => JSON.stringify([r.finding.path, "new", r.finding.line])) : [],
    count: open.length, byFile, reviewed, reviewScope: reviewed ? report?.scope : undefined,
    summary: reviewed && latest ? reviewSummary(latest) : undefined,
    render: (anchor: DiffAnchor) => reviewed && anchor.side === "new" ? current.filter(r => anchored(r) && r.status === "Open" && r.finding.path === anchor.path && r.finding.line === anchor.line).map(r => card(r, true)) : null,
    panel: <div className="code-findings">
      <div className="code-review-setup">
        <div className="code-row code-review-presets">{Object.keys(reviewPresets).map(p => <button key={p} className="code-btn" onClick={() => setFocus(reviewPresets[p])}>{p}</button>)}</div>
        <fieldset><legend>Review focus</legend><div className="code-focus-options">
          {options.map(o => <label key={o}><input type="checkbox" checked={focus.includes(o)} onChange={() => setFocus(s => s.includes(o) ? s.filter(i => i !== o) : [...s,o])} />{o}</label>)}
        </div></fieldset>
        <label className="code-review-scope">Scope (optional)<input value={scope} onChange={e => setScope(e.target.value)} placeholder="File, directory, or concern" /></label>
        <div className="code-row">
          <button type="button" className="code-btn primary" disabled={!focus.length || busy || loading || !diff?.diff} onClick={() => void send(reviewPrompt(focus, fingerprint, scope.trim()))}>
            <CodeIcon name="spark" size={15} />{waiting && busy ? "Reviewing…" : latest ? "Review again" : "Start review"}
          </button>
          <button type="button" className="code-turn-action" disabled={busy || loading} onClick={refresh}>{loading ? "Refreshing…" : "Refresh changes"}</button>
        </div>
        <small role="status">{busy ? (waiting ? "Review in progress." : "The agent is working.") : loading ? "Loading current changes…" : !focus.length ? "Select at least one focus area." : !diff ? "Changes are unavailable. Refresh changes to load the current diff." : !diff.diff ? "No changes to review. Stage new files to include them." : "The agent will inspect the changes without editing files."}</small>
        {needsReview && <small role="status">This report does not match the current diff. Review again before applying fixes.</small>}
      </div>
      {reviewed && latest && reviewSummary(latest) && <p className="code-review-summary">{reviewSummary(latest)}</p>}
      {records.length > 0 ? <>
        <div className="code-finding-summary"><strong>{open.length} open · {records.length} total</strong>
          {!!fixable.length && <button className="code-btn" disabled={busy || loading} onClick={() => fix(fixable)}>Fix selected ({fixable.length})</button>}
          {!!pending.length && <button className="code-btn" disabled={busy || loading} onClick={() => verify(pending)}>Verify selected ({pending.length})</button>}
          {!!resolvable.length && <button className="code-btn" disabled={busy} onClick={() => change(resolvable, "Resolved")}>Resolve selected ({resolvable.length})</button>}
        </div>
        <div className="code-finding-filters">
          {([["severity", ["High", "Medium", "Low"]], ["category", categories], ["status", ["Open", "Fixing", "Pending verification", "Verified", "Resolved", "Dismissed", "Outdated"]], ["file", paths]] as [keyof typeof filters, string[]][]).map(([k, values]) =>
            <label key={k}>{k}<select value={filters[k]} onChange={e => setFilters(s => ({...s, [k]: e.target.value}))}><option>All</option>{values.map(v => <option key={v}>{v}</option>)}</select></label>)}
        </div>
        {visible.map(r => card(r))}
        {!visible.length && <p>No findings match these filters.</p>}
      </> : <div className="code-finding-empty" role="status"><CodeIcon name="panel" size={26} />
        <strong>{waiting && busy ? "Review in progress" : latest?.trim() === "No findings." || reviewed ? "No issues found" : latest ? "Review response" : "No review yet"}</strong>
        {latest && !parseFindings(latest).length && !reviewed ? <p>{latest}</p> : !latest && <p>Findings will link to affected lines.</p>}
      </div>}
    </div>
  };
}
