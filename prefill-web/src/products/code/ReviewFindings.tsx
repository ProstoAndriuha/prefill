import { useState } from "react";
import { parseFindings, reviewHistory, reviewPrompt } from "./findings";
import type { DiffAnchor } from "./DiffViewer";
import type { GitDiffResult } from "./api";
import { parseDiff } from "./diffModel";

const options = ["Correctness", "Security", "Performance", "Tests"];
export function useFindings(thread: string, items: {kind:string; body:string}[], diff: GitDiffResult | null, send: (prompt:string)=>Promise<boolean>, busy:boolean) {
  const [focus, setFocus] = useState(options.slice(0, 2));
  const [selected, setSelected] = useState<string[]>([]);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const { waiting, reports } = reviewHistory(items);
  const latest = reports.at(-1);
  const findings = parseFindings(latest ?? "");
  const key = (id: string) => JSON.stringify([thread, reports.length, id]);
  const visible = findings.filter(f => !dismissed.includes(key(f.id)));
  const files = visible.length && diff ? parseDiff(diff.diff) : [];
  function outdated(f: typeof findings[number]) {
    return diff && !files.some(file => file.path === f.path && file.hunks.some(h => h.lines.some(l => l.newLine === f.line)));
  }
  const chosen = visible.filter(f => selected.includes(key(f.id)) && !outdated(f));
  function request(list: typeof findings, action = "Fix") {
    void send(action + " the following review findings. Verify each against the current code first.\n" +
      list.map(f => f.path + ":" + f.line + " — " + f.body).join("\n")).then(ok => { if (ok) setSelected([]); });
  }
  function card(f: typeof findings[number], inline = false) {
    const id = key(f.id);
    return <article className="code-finding" key={id}>
      <div className="code-row">
        {!inline && <input type="checkbox" aria-label={"Select " + f.path + ":" + f.line} disabled={!!outdated(f)} checked={selected.includes(id)} onChange={() => setSelected(s => s.includes(id) ? s.filter(i => i !== id) : [...s,id])} />}
        <strong>{f.severity}</strong>
        {!inline && <button type="button" className="code-turn-action" onClick={() => window.dispatchEvent(new CustomEvent("code:review-file", {detail:f}))}>{f.path}:{f.line}</button>}
        {outdated(f) && <small>Outside current diff</small>}
      </div>
      <p>{f.body}</p>
      <div className="code-row">
        <button className="code-btn" disabled={busy || !!outdated(f)} onClick={() => request([f])}>Fix with agent</button>
        <button className="code-turn-action" disabled={busy} onClick={() => request([f], "Explain without editing")}>Explain</button>
        <button className="code-turn-action" onClick={() => setDismissed(s => [...s,id])}>Dismiss</button>
      </div>
    </article>;
  }
  const previous = parseFindings(reports.at(-2) ?? "").filter(f => !findings.some(g => g.id === f.id));
  return {
    keys: visible.map(f => JSON.stringify([f.path, "new", f.line])),
    count: visible.length,
    render: (anchor: DiffAnchor) => anchor.side === "new" ? visible.filter(f => f.path === anchor.path && f.line === anchor.line).map(f => card(f, true)) : null,
    panel: <div className="code-findings">
      <fieldset><legend>Review focus</legend>
        {options.map(o => <label key={o}><input type="checkbox" checked={focus.includes(o)} onChange={() => setFocus(s => s.includes(o) ? s.filter(i => i !== o) : [...s,o])} /> {o}</label>)}
      </fieldset>
      <div className="code-row">
        <button className="code-btn primary" disabled={!focus.length || busy || !diff?.diff} onClick={() => void send(reviewPrompt(focus))}>{waiting && busy ? "Reviewing…" : latest ? "Review again" : "Start review"}</button>
        {!!chosen.length && <button className="code-btn" disabled={busy} onClick={() => request(chosen)}>Fix selected ({chosen.length})</button>}
      </div>
      {latest && !findings.length && <p>{latest}</p>}
      {visible.map(f => card(f))}
      {visible.length < findings.length && <button className="code-turn-action" onClick={() => setDismissed([])}>Restore dismissed findings</button>}
      {!!previous.length && (findings.length > 0 || latest?.trim() === "No findings.") && <details><summary>No longer reported ({previous.length})</summary>{previous.map(f => <p key={f.id}>{f.path}:{f.line} — {f.body}</p>)}</details>}
    </div>
  };
}
