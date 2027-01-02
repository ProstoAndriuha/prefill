import { anchorKey, DiffFileBody, type DiffAnchor } from "./DiffViewer";
import { reviewSummary } from "./diffModel";
import { MarkdownView } from "./MarkdownView";
import "./diffViewer.css";
import { ExplorerTree } from "./review-tools";
import type { useReviewController } from "./useReviewController";
export function ReviewPanelView({ c }: { c: ReturnType<typeof useReviewController> }) {
 const {
    diff,
    loading,
    error,
    onRefresh,
    expanded,
    target,
    renderFinding,
    summary,
    saved,
    setSaved,
    recent,
    setRecent,
    mode,
    setMode,
    hideWhitespace,
    setHideWhitespace,
    collapsed,
    setCollapsed,
    draft,
    setDraft,
    setBody,
    copyStatus,
    focused,
    setFocused,
    explorerMode,
    setExplorerMode,
    setSelectedHunks,
    submitting,
    sendError,
    root,
    files,
    orderedFiles,
    lineLookup,
    stale,
    staleCount,
    visibleAnchors,
    baseline,
    diffSignature,
    viewedCount,
    selection,
    changedSinceReview,
    copyPath,
    copyDiff,
    start,
    send,
    sendComments,
    requestReview,
    hunkActions,
    explorerFile,
    editor,
    commentView,
    activePath,
    tabAnchor,
    actionContext,
    missingTarget,
  } = c;
return <div className="code-review-wrap dv-review" ref={root}>
    <div className="dv-review-head">
      <div className="dv-controls">
        <strong>{files.length} {files.length === 1 ? "file" : "files"}</strong>
        <span className="dv-totals"><b>+{files.reduce((n,f) => n + f.additions, 0)}</b> <i>−{files.reduce((n,f) => n + f.deletions, 0)}</i></span>
        <button type="button" onClick={onRefresh} disabled={loading}>{loading ? "Refreshing…" : "Refresh"}</button>
        <button type="button" disabled={!diff?.diff} onClick={() => void copyDiff()}>Copy diff</button>
        <button type="button" onClick={() => setMode(mode === "unified" ? "split" : "unified")}>{mode === "unified" ? "Split" : "Unified"}</button>
        <details className="dv-options">
          <summary aria-label="Review options" title="Review options">•••</summary>
          <div>
            <label><input type="checkbox" disabled={!!draft || !!saved.comments.length} checked={hideWhitespace} onChange={e => setHideWhitespace(e.target.checked)} /> Ignore whitespace</label>
            <button type="button" disabled={submitting || !files.length} onClick={() => void send(`Walk me through these changes in a recommended reading order. Link each step with path:line references.${actionContext}`)}>Walkthrough</button>
            <button type="button" disabled={!files.length} onClick={() => { setRecent(false); setSaved(prev => ({ ...prev, reviewed: diffSignature, baseline })); }}>Mark review complete</button>
            <small>J / K to navigate · ⌘ / Ctrl + Enter to add a comment</small>
          </div>
        </details>
      </div>
      {!!files.length && <>
        <section className="dv-summary" aria-label="Change summary">
          <strong>Behavior and risk</strong>
          {summary?.trim() ? <MarkdownView text={summary} /> : <p>{reviewSummary(files)}</p>}
        </section>
        <div className="dv-progress"><span>Review progress · {viewedCount} of {files.length} viewed</span>
          <progress value={viewedCount} max={files.length} aria-label="Files viewed" /></div>
        <div className="dv-controls dv-review-scopes">
          <button type="button" disabled={submitting} onClick={() => requestReview("entire branch against " + (diff?.base ?? "base branch"))}>Review branch</button>
          <button type="button" disabled={submitting || !activePath} onClick={() => requestReview("file " + activePath)}>Review file</button>
          <button type="button" disabled={submitting || !selection.length} onClick={() => requestReview("selected hunks: " + selection.join(", "))}>Review selection{selection.length ? ` (${selection.length})` : ""}</button>
          {!!selection.length && <button type="button" onClick={() => setSelectedHunks(new Set())}>Clear selection</button>}
        </div>
        <details className="dv-explorer" open={expanded || undefined}>
          <summary>Changed files</summary>
          <div className="dv-controls"><button type="button" onClick={() => setExplorerMode(explorerMode === "tree" ? "flat" : "tree")}>{explorerMode === "tree" ? "Flat list" : "Tree view"}</button>
            <small>Ordered by findings, then change size</small></div>
          {explorerMode === "tree" ? <ExplorerTree files={orderedFiles} renderFile={explorerFile} /> :
            orderedFiles.map(file => <div key={file.path}>{explorerFile(file, file.path)}</div>)}
        </details>
      </>}
      {saved.reviewed && <label className="dv-since"><input type="checkbox" checked={recent} onChange={e => setRecent(e.target.checked)} /> {changedSinceReview ? "Only files changed since last review" : "No changes since last review"}</label>}
      {copyStatus && <small role="status">{copyStatus}</small>}
    </div>
    {missingTarget && <div className="code-review-error" role="status">The requested file {target?.path} is not present in the current diff.</div>}
    {error && <div role="alert" className="code-review-error">{error}</div>}
    {sendError && <div role="alert" className="code-review-error">{sendError}</div>}
    {loading && <div role="status" className="code-review-loading">Preparing workspace diff…</div>}
    {!loading && !files.length && <p className="dv-empty-message">{diff ? "No textual tracked changes available." : "Workspace diff unavailable. Refresh to load current changes."}</p>}
    {orderedFiles.filter(f => !recent || saved.baseline?.[f.path] !== baseline[f.path]).map(file => {
      const isCollapsed = collapsed.has(file.path);
      const viewed = saved.viewed[file.path] === baseline[file.path];
      return <section className="dv-file" key={file.path} data-file={file.path}>
        <div className="dv-file-head">
          <button type="button" className="dv-file-toggle" aria-expanded={!isCollapsed} onClick={() => setCollapsed(prev => { const next = new Set(prev); if (next.has(file.path)) next.delete(file.path); else next.add(file.path); return next; })}><svg className="dv-chevron" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d={isCollapsed ? "m6 4 4 4-4 4" : "m4 6 4 4 4-4"}/></svg><span>{file.path}</span></button>
          <button type="button" className="dv-copy-path" title="Copy path" aria-label={`Copy path ${file.path}`} onClick={() => void copyPath(file.path)}><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true"><rect x="5" y="5" width="9" height="9" rx="2"/><path d="M10 4V2H2v8h2"/></svg></button>
          <span className="dv-counts"><b>+{file.additions}</b> <i>−{file.deletions}</i></span>
          <label><input type="checkbox" checked={viewed} onChange={e => setSaved(prev => ({ ...prev, viewed: { ...prev.viewed, [file.path]: e.target.checked ? baseline[file.path] : "" } }))} /> Viewed</label>
        </div>
        {!isCollapsed && diff?.images?.[file.path] && /^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(diff.images[file.path]) &&
          <img className="dv-image" src={diff.images[file.path]} alt={file.path} />}
        {!isCollapsed && <DiffFileBody file={file} mode={mode} hideWhitespace={hideWhitespace} focused={focused} tabAnchor={tabAnchor} onAnchorFocus={a => setFocused(anchorKey(a))} visibleAnchors={visibleAnchors} renderHunkActions={(hunk, index) => hunkActions(file, hunk, index)} onComment={(a: DiffAnchor, end?: number) => start(a, undefined, end)}
          renderAfter={a => <>{renderFinding?.(a)}{saved.comments.filter(c => anchorKey(c) === anchorKey(a) && !stale(c)).map(commentView)}
            {draft && anchorKey(draft.anchor) === anchorKey(a) && editor}</>} />}
        {!isCollapsed && saved.comments.filter(c => c.path === file.path && stale(c)).map(commentView)}
      </section>;
    })}
    {saved.comments.filter(c => !files.some(f => f.path === c.path)).map(commentView)}
    {draft && !lineLookup.has(anchorKey(draft.anchor)) && editor}
    {saved.comments.length > 0 && <div className="dv-pending">
      <strong>{saved.comments.length} pending {saved.comments.length === 1 ? "comment" : "comments"}</strong>
      {staleCount > 0 && <small>{staleCount} outdated. Edit or delete before sending.</small>}
      <button type="button" disabled={submitting} onClick={() => { if (window.confirm("Discard all pending review comments?")) { setSaved(prev => ({ ...prev, comments: [] })); setDraft(null); setBody(""); } }}>Discard</button>
      <button type="button" disabled={submitting || !!staleCount || !!draft} onClick={sendComments}>{submitting ? "Sending…" : "Send to agent"}</button>
    </div>}
  </div>;
}
