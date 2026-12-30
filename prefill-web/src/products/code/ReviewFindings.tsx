import { CodeIcon } from "./CodeIcon";
import { useState } from "react";
import { parseFindings, reviewFingerprint, reviewRecords, reviewPrompt } from "./findings";
import type { DiffAnchor } from "./DiffViewer";
import type { GitDiffResult } from "./api";
import { parseDiff } from "./diffModel";

const options = ["Correctness", "Security", "Performance", "Tests"];
export function useFindings(thread: string, items: {kind:string; body:string}[], diff: GitDiffResult | null, send: (prompt:string)=>Promise<boolean>, busy:boolean, loading:boolean, refresh: () => void) {
  const [focus, setFocus] = useState(options.slice(0, 2));
  const [selected, setSelected] = useState<string[]>([]);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const { waiting, reports } = reviewRecords(items);
  const report = reports.at(-1);
  const latest = report?.body;
  const fingerprint = diff ? reviewFingerprint(diff.diff) : undefined;
  const verified = !!report?.fingerprint && report.fingerprint === fingerprint && !busy && !loading;
  const needsReview = !!report && !!diff && !busy && !loading && !verified;
  const findings = parseFindings(latest ?? "");
  const key = (id: string) => JSON.stringify([thread, reports.length, id]);
  const visible = findings.filter(f => !dismissed.includes(key(f.id)));
  const files = visible.length && diff ? parseDiff(diff.diff) : [];
  function outdated(f: typeof findings[number]) {
    return !verified || !files.some(file => file.path === f.path && file.hunks.some(h => h.lines.some(l => l.newLine === f.line)));
  }
  const chosen = visible.filter(f => selected.includes(key(f.id)) && !outdated(f));
  function request(list: typeof findings, action = "Fix") {
    void send(action + " the following review findings. Verify each against the current code first.\n" +
      list.map(f => f.path + ":" + f.line + " — " + f.body).join("\n")).then(ok => { if (ok) setSelected([]); });
  }
  function card(f: typeof findings[number], inline = false) {
    const id = key(f.id);
    return <article className="code-finding" data-severity={f.severity.toLowerCase()} key={id}>
      <div className="code-row">
        {!inline && <input type="checkbox" aria-label={"Select " + f.path + ":" + f.line} disabled={!!outdated(f)} checked={selected.includes(id)} onChange={() => setSelected(s => s.includes(id) ? s.filter(i => i !== id) : [...s,id])} />}
        <strong className="code-severity">{f.severity}</strong>
        {!inline && <button type="button" className="code-turn-action code-finding-location" disabled={outdated(f)} onClick={() => window.dispatchEvent(new CustomEvent("code:review-file", {detail:f}))}>{f.path}:{f.line}</button>}
        {outdated(f) && <small>{!verified ? "Report not verified against current changes" : "Outside current diff"}</small>}
      </div>
      <p>{f.body}</p>
      <div className="code-row">
        <button className="code-btn" disabled={busy || !!outdated(f)} onClick={() => request([f])}>Fix with agent</button>
        <button className="code-turn-action" disabled={busy || outdated(f)} onClick={() => request([f], "Explain without editing")}>Explain</button>
        <button className="code-turn-action" onClick={() => setDismissed(s => [...s,id])}>Dismiss</button>
      </div>
    </article>;
  }
  const previous = parseFindings(reports.at(-2)?.body ?? "").filter(f => !findings.some(g => g.id === f.id));
  return {
    keys: verified ? visible.map(f => JSON.stringify([f.path, "new", f.line])) : [],
    count: visible.length,
    render: (anchor: DiffAnchor) => verified && anchor.side === "new" ? visible.filter(f => f.path === anchor.path && f.line === anchor.line).map(f => card(f, true)) : null,
    panel: <div className="code-findings">
      <div className="code-review-setup">
        <fieldset>
          <legend>Review focus</legend>
          <div className="code-focus-options">
            {options.map(o => <label key={o}>
              <input type="checkbox" checked={focus.includes(o)} onChange={() => setFocus(s => s.includes(o) ? s.filter(i => i !== o) : [...s,o])} />
              {o}
            </label>)}
          </div>
        </fieldset>
        <div className="code-row">
          <button type="button" className="code-btn primary" disabled={!focus.length || busy || loading || !diff?.diff} onClick={() => void send(reviewPrompt(focus, fingerprint))}>
            <CodeIcon name="spark" size={15} />{waiting && busy ? "Reviewing…" : latest ? "Review again" : "Start review"}
          </button>
          <button type="button" className="code-turn-action" disabled={busy || loading} onClick={refresh}>{loading ? "Refreshing…" : "Refresh changes"}</button>
        </div>
        <small role="status">{busy ? (waiting ? "Review in progress." : "The agent is working. Changes will be available when it finishes.") : loading ? "Loading current changes…" : !focus.length ? "Select at least one focus area." : !diff ? "Changes are unavailable. Refresh changes to load the current diff." : !diff.diff ? "No changes to review. Stage new files to include them." : "The agent will inspect the changes without editing files."}</small>
        {needsReview && <small role="status">This report does not match the current diff. Review again before applying fixes.</small>}
      </div>
      {visible.length > 0 ? <div className="code-finding-summary">
        <strong>{visible.length} {visible.length === 1 ? "finding" : "findings"}</strong>
        {!!chosen.length && <button className="code-btn" disabled={busy} onClick={() => request(chosen)}>Fix selected ({chosen.length})</button>}
      </div> : <div className="code-finding-empty" role="status">
        <CodeIcon name="panel" size={26} />
        <strong>{waiting && busy ? "Review in progress" : findings.length ? "All findings dismissed" : latest?.trim() === "No findings." ? (verified ? "No issues found" : "Previous review found no issues") : latest ? "Review response" : "No review yet"}</strong>
        {latest && !findings.length && latest.trim() !== "No findings." ? <p>{latest}</p> : !latest && <p>Findings will link to the affected lines so you can inspect the code or ask the agent for a fix.</p>}
      </div>}
      {visible.map(f => card(f))}
      {visible.length < findings.length && <button className="code-turn-action" onClick={() => setDismissed(ids => ids.filter(id => !findings.some(f => key(f.id) === id)))}>Restore dismissed findings</button>}
      {!!previous.length && (findings.length > 0 || latest?.trim() === "No findings.") && <details><summary>No longer reported ({previous.length})</summary>{previous.map(f => <p key={f.id}>{f.path}:{f.line} — {f.body}</p>)}</details>}
    </div>
  };
}
