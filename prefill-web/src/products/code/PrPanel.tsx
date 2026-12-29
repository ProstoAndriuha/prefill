import { useEffect, useRef, useState } from "react";
import { codeApi, type GitDiffResult, type PrDraft, type PrStatus, type ThreadRow } from "./api";
import "./pr-panel.css";

function safeLink(value: string | null): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}

function parseAgentDraft(response: string): Pick<PrDraft, "title" | "body"> | null {
  const raw = response.trim().replace(/^\x60\x60\x60(?:json)?\s*/i, "").replace(/\s*\x60\x60\x60$/, "");
  try {
    const data: unknown = JSON.parse(raw);
    if (!data || typeof data !== "object") return null;
    const { title, summary, testing } = data as Record<string, unknown>;
    if (typeof title !== "string" || typeof summary !== "string" || typeof testing !== "string" || !title.trim()) return null;
    return {
      title: title.trim().slice(0, 500),
      body: `## Summary\n\n${summary.trim()}\n\n## Testing\n\n${testing.trim() || "No verified test results provided."}`.slice(0, 100000),
    };
  } catch { return null; }
}

export function PrPanel({ thread, diff, onSendReview, onCreated, latestResponse }: {
  thread: ThreadRow;
  diff: GitDiffResult | null;
  onSendReview: (prompt: string) => Promise<boolean>;
  onCreated: () => Promise<void>;
  latestResponse?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [status, setStatus] = useState<PrStatus | null>(null);
  const [draft, setDraft] = useState<PrDraft>({ title: "", body: "", draft: true });
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [generationBase, setGenerationBase] = useState<string | null>(null);
  const [agentReady, setAgentReady] = useState(false);
  const request = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; request.current++; };
  }, []);

  function generated(): PrDraft {
    const files = diff?.files ?? [];
    return {
      title: thread.title,
      body: files.length
        ? `## Summary\n\nChanges to ${files.length} tracked file${files.length === 1 ? "" : "s"}.\n\n## Changed files\n\n${files.map(f => `- \`${f.path}\` (${f.status})`).join("\n")}\n\n## Testing\n\n- [ ] Add verification details`
        : "## Summary\n\nDescribe the changes.\n\n## Testing\n\n- [ ] Add verification details",
      draft: true,
    };
  }

  async function refresh() {
    const seq = ++request.current;
    setLoading(true);
    setError(null);
    try {
      const result = await codeApi.getPr(thread.id);
      if (!mounted.current || seq !== request.current) return;
      setStatus(result);
      setDraft(typeof result.draft.title === "string" ? {
        title: result.draft.title,
        body: result.draft.body ?? "",
        draft: result.draft.draft ?? true,
      } : generated());
    } catch (e) {
      if (mounted.current && seq === request.current) setError(e instanceof Error ? e.message : "Could not load pull request.");
    } finally {
      if (mounted.current && seq === request.current) setLoading(false);
    }
  }

  function open() {
    setConfirm(false);
    setNotice(null);
    setStatus(null);
    dialog.current?.showModal();
    void refresh();
  }

  async function save(publish: boolean) {
    if (busy || !draft.title.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await codeApi.savePrDraft(thread.id, draft);
      if (publish) {
        const result = await codeApi.createPr(thread.id, draft);
        if (result.pr_number) {
          setNotice("Pull request created.");
          await onCreated();
          await refresh();
        } else {
          setNotice(result.pr_url ? "Branch pushed. Finish creating the pull request on GitHub." : "Branch pushed. No pull request was created.");
          if (result.pr_url) setStatus(prev => prev ? { ...prev, url: result.pr_url, number: null } : prev);
          await onCreated();
        }
        setConfirm(false);
      } else {
        setNotice("Preparation saved.");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save pull request.");
      setConfirm(false);
    } finally { setBusy(false); }
  }

  async function requestDraft() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const prompt = [
        "Prepare a pull request description from the current workspace changes and conversation.",
        "Respond with only a JSON object containing string fields title, summary, and testing.",
        "Summarize the actual changes. Include only test results verified in this session or workspace output.",
        "If no tests were verified, say so. Do not modify files, commit, push, or publish anything.",
      ].join("\n");
      const sent = await onSendReview(prompt);
      if (sent) {
        setGenerationBase(latestResponse ?? "");
        setAgentReady(true);
        setNotice("Draft requested. Import the response when the agent finishes.");
      } else setError("Could not request a draft from the agent.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not request a draft.");
    } finally { setBusy(false); }
  }

  function importDraft() {
    const parsed = parseAgentDraft(latestResponse ?? "");
    if (!parsed) {
      setError("The latest response does not contain the requested draft format.");
      return;
    }
    setDraft(prev => ({ ...prev, ...parsed }));
    setAgentReady(false);
    setGenerationBase(null);
    setError(null);
    setNotice("Draft imported. Review the summary and test results before creating the PR.");
  }

  async function address() {
    if (!status?.comments.length || busy) return;
    const prompt = ["Please address these pull request review comments:", ...status.comments.map(c =>
      `- \`${c.path}:${c.line ?? c.original_line ?? "?"}\`: ${c.body}`)].join("\n");
    setBusy(true);
    setError(null);
    try {
      if (await onSendReview(prompt)) {
        setNotice("Review comments sent to the agent.");
      } else setError("Could not send comments to the agent.");
    } finally { setBusy(false); }
  }

  return <>
    <button type="button" className="code-btn code-pr-trigger" onClick={open}>{thread.pr_number ? "Pull request" : "Prepare PR"}</button>
    <dialog ref={dialog} className="code-pr-dialog" onCancel={e => { if (busy) e.preventDefault(); }}>
      <div className="code-pr-heading">
        <h2>{thread.pr_number ? "Pull request" : confirm ? "Review and publish" : "Prepare pull request"}</h2>
        <button type="button" className="code-mini-btn" aria-label="Close pull request" disabled={busy} onClick={() => dialog.current?.close()}>×</button>
      </div>
      <div className="code-pr-branches" aria-label="Pull request branches">
        <span>{thread.branch_name ?? "Workspace branch"}</span>
        <span aria-hidden="true">→</span>
        <span>{thread.base_branch}</span>
      </div>
      {loading && <p role="status">Loading pull request…</p>}
      {error && <p role="alert" className="code-review-error">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {status && <div className="code-pr-content">
        {safeLink(status.url) && <p className="pr-link"><a href={safeLink(status.url)} target="_blank" rel="noreferrer">{status.number ? `Open PR #${status.number}` : "Open GitHub compare page"} ↗</a></p>}
        {status.status && <div className="pr-overview"><strong>{status.status.title}</strong><span>{status.status.merged ? "Merged" : status.status.draft ? "Draft" : status.status.state}</span></div>}
        {status.remote_error && <p role="alert">{status.remote_error}</p>}
        {status.checked_at && <p>Last refreshed {new Date(status.checked_at).toLocaleString()}</p>}
        {status.number ? <>
          <h3>Checks <small>{status.checks.length}</small></h3>
          {status.checks.length ? <ul className="pr-checks">{status.checks.map(c => <li key={c.id}><span className="pr-result" data-result={c.conclusion}>{c.conclusion === "success" ? "✓" : c.conclusion === "failure" ? "×" : "·"}</span>{safeLink(c.html_url) ? <a href={safeLink(c.html_url)} target="_blank" rel="noreferrer">{c.name}</a> : c.name} <small>{c.conclusion ?? c.status}</small></li>)}</ul> : <p>No checks available.</p>}
          <h3>Review comments <small>{status.comments.length}</small></h3>
          {status.comments.length ? <>
            <ul className="pr-comments">{status.comments.map(c => <li key={c.id}><strong>{c.path}:{c.line ?? c.original_line ?? "?"}</strong><p>{c.body}</p></li>)}</ul>
            <button type="button" className="code-btn primary" disabled={busy} onClick={() => void address()}>Send comments to agent</button>
          </> : <p>No review comments available.</p>}
          <button type="button" className="code-btn" disabled={busy || loading} onClick={() => void refresh()}>Refresh status</button>
        </> : confirm ? <div className="pr-final">
          <h3>{draft.draft ? "Create draft pull request?" : "Create pull request?"}</h3>
          <strong>{draft.title}</strong>
          <p>Prefill will commit your workspace changes, push the branch and open a pull request on GitHub.</p>
          <div className="code-pr-actions">
            <button type="button" className="code-btn" disabled={busy} onClick={() => setConfirm(false)}>Back to edit</button>
            <button type="button" className="code-btn primary" disabled={busy} onClick={() => void save(true)}>{busy ? "Creating…" : "Confirm creation"}</button>
          </div>
        </div> : <>
          <label>Title<input className="code-input" value={draft.title} maxLength={500} onChange={e => setDraft({ ...draft, title: e.target.value })} /></label>
          <label>Description<textarea value={draft.body} maxLength={100000} rows={12} onChange={e => setDraft({ ...draft, body: e.target.value })} /></label>
          <label className="code-pr-checkbox"><input type="checkbox" checked={draft.draft} onChange={e => setDraft({ ...draft, draft: e.target.checked })} /> Create as draft PR</label>
          <div className="code-pr-assist">
            <button type="button" className="code-btn" disabled={busy} onClick={() => setDraft(generated())}>Reset from changes</button>
            <button type="button" className="code-btn" disabled={busy} onClick={() => void requestDraft()}>Generate with agent</button>
            {agentReady && <button type="button" className="code-btn" disabled={busy || !latestResponse || latestResponse === generationBase || !parseAgentDraft(latestResponse)} onClick={importDraft}>Import agent draft</button>}
          </div>
          <div className="code-pr-actions">
            <button type="button" className="code-btn" disabled={busy || !draft.title.trim()} onClick={() => void save(false)}>Save draft</button>
            <button type="button" className="code-btn primary" disabled={busy || !draft.title.trim() || !thread.repo_id || !diff?.files.length} onClick={() => setConfirm(true)}>Create PR</button>
          </div>
          {!thread.repo_id && <p>Connect a repository to create a pull request.</p>}
        </>}
      </div>}
    </dialog>
  </>;
}
