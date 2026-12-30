import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { GitDiffResult } from "./api";
import { anchorKey, DiffFileBody, type DiffAnchor } from "./DiffViewer";
import { parseDiff, type DiffFile } from "./diffModel";
import { MarkdownView } from "./MarkdownView";
import "./diffViewer.css";

interface Comment extends DiffAnchor { id: string; body: string; endLine?: number; rangeText?: string[] }
interface Saved { comments: Comment[]; viewed: Record<string, string>; reviewed?: string; baseline?: Record<string,string> }
interface Draft { anchor: DiffAnchor; id?: string; endLine?: number }
function readDraft(key: string): { draft: Draft | null; body: string } {
  try { const value = JSON.parse(localStorage.getItem(key + ":draft") || "{}"); return { draft: value.draft ?? null, body: typeof value.body === "string" ? value.body : "" }; } catch { return { draft: null, body: "" }; }
}
interface ReviewProps {
  diff: GitDiffResult | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onSendReview: (prompt: string) => Promise<boolean>;
  threadId?: string;
  expanded?: boolean;
  target?: { path: string; line?: number; nonce: number };
  reviewerInitial?: string;
  findingKeys?: string[];
  renderFinding?: (anchor: DiffAnchor) => ReactNode;
}

function signature(text: string) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(36);
}
function readSaved(key: string): Saved {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "{}") as Partial<Saved>;
    return { comments: Array.isArray(saved.comments) ? saved.comments.filter(c => c && typeof c.path === "string" && typeof c.body === "string" && typeof c.line === "number" && (c.side === "old" || c.side === "new")) : [], viewed: saved.viewed && typeof saved.viewed === "object" ? saved.viewed : {}, reviewed: saved.reviewed, baseline: saved.baseline };
  } catch { return { comments: [], viewed: {} }; }
}
function allAnchors(files: DiffFile[], changesOnly = false): DiffAnchor[] {
  return files.flatMap(file => file.hunks.flatMap(h => h.lines.flatMap<DiffAnchor>(l => {
    if (changesOnly && l.kind === "context") return [];
    if (l.kind === "del" && l.oldLine !== undefined) return [{ path: file.path, side: "old" as const, line: l.oldLine, text: l.text }];
    if (l.newLine !== undefined) return [{ path: file.path, side: "new" as const, line: l.newLine, text: l.text }];
    return [];
  })));
}
export function ReviewPanel(props: ReviewProps) {
  return <ReviewContent key={props.threadId ?? "workspace"} {...props} />;
}
function ReviewContent({ diff, loading, error, onRefresh, onSendReview, threadId, expanded, target, renderFinding, findingKeys, reviewerInitial }: ReviewProps) {
  const storageKey = `prefill:code-review:v1:${threadId ?? "workspace"}`;
  const [saved, setSaved] = useState(() => readSaved(storageKey));
  const [recent, setRecent] = useState(false);
  const [mode, setMode] = useState<"unified" | "split">(expanded ? "split" : "unified");
  const [hideWhitespace, setHideWhitespace] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [draft, setDraft] = useState<Draft | null>(() => readDraft(storageKey).draft);
  const [body, setBody] = useState(() => readDraft(storageKey).body);
  const [copyStatus, setCopyStatus] = useState("");
  const [focused, setFocused] = useState("");
  const [selectedPath, setSelectedPath] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [sendError, setSendError] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const files = useMemo(() => {
    const parsed = parseDiff(diff?.diff ?? "");
    for (const path of Object.keys(diff?.images ?? {})) {
      if (!parsed.some(f => f.path === path)) parsed.push({ path, oldPath: path, additions: 0, deletions: 0, hunks: [], raw: path });
    }
    return parsed;
  }, [diff]);
  const anchors = useMemo(() => allAnchors(files), [files]);
  const changes = useMemo(() => allAnchors(files, true), [files]);
  const lineLookup = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of files) for (const h of f.hunks) for (const l of h.lines) {
      if (l.oldLine !== undefined) map.set(anchorKey({ path: f.path, side: "old", line: l.oldLine }), l.text);
      if (l.newLine !== undefined) map.set(anchorKey({ path: f.path, side: "new", line: l.newLine }), l.text);
    }
    return map;
  }, [files]);
  function rangeAt(a: DiffAnchor, end = a.line): string[] | undefined {
    if (end < a.line || end - a.line > 99) return undefined;
    const result: string[] = [];
    for (let line = a.line; line <= end; line++) {
      const text = lineLookup.get(anchorKey({ ...a, line }));
      if (text === undefined) return undefined;
      result.push(text);
    }
    return result;
  }
  const stale = (c: Comment) => {
    const range = rangeAt(c, c.endLine);
    return !range || range[0] !== c.text || (!!c.rangeText && JSON.stringify(range) !== JSON.stringify(c.rangeText));
  };
  const draftValid = !!draft && rangeAt(draft.anchor, draft.endLine)?.[0] === draft.anchor.text;
  const staleCount = saved.comments.filter(stale).length;
  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(saved)); } catch { /* Storage can be unavailable */ }
  }, [saved, storageKey]);
  useEffect(() => {
    try { localStorage.setItem(storageKey + ":draft", JSON.stringify({ draft, body })); } catch { /* Storage can be unavailable */ }
  }, [draft, body, storageKey]);
  const visibleAnchors = new Set([...saved.comments.map(anchorKey), ...(findingKeys ?? [])]);
  if (draft) visibleAnchors.add(anchorKey(draft.anchor));
  const baseline = useMemo(() => Object.fromEntries(files.map(f => [f.path, signature(f.raw + (diff?.images?.[f.path] ?? ""))])), [files, diff]);
  const diffSignature = signature(JSON.stringify(baseline));
  const changedSinceReview = !!saved.reviewed && saved.reviewed !== diffSignature;
  async function copyPath(path: string) {
    try { await navigator.clipboard.writeText(path); setCopyStatus("Path copied."); }
    catch { setCopyStatus("Unable to copy path."); }
  }
  function jump(a: DiffAnchor) {
    setRecent(false);
    setSelectedPath(a.path);
    setCollapsed(prev => { const next = new Set(prev); next.delete(a.path); return next; });
    setFocused(anchorKey(a));
    requestAnimationFrame(() => {
      const node = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-anchor]") ?? []).find(el => el.dataset.anchor === anchorKey(a));
      if (node) { node.scrollIntoView({ block: "center" }); node.focus({ preventScroll: true }); }
      else Array.from(root.current?.querySelectorAll<HTMLElement>("[data-file]") ?? []).find(el => el.dataset.file === a.path)?.scrollIntoView({ block: "start" });
    });
  }
  useEffect(() => {
    if (!target || !files.length) return;
    setRecent(false);
    const a = anchors.find(a => a.path === target.path && (target.line === undefined || (a.side === "new" && a.line === target.line)));
    if (a) jump(a);
    else Array.from(root.current?.querySelectorAll<HTMLElement>("[data-file]") ?? []).find(el => el.dataset.file === target.path)?.scrollIntoView({ block: "start" });
    // A new nonce explicitly requests navigation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.nonce, files]);
  useEffect(() => {
    function keydown(e: KeyboardEvent) {
      if (e.altKey || e.ctrlKey || e.metaKey || (e.target instanceof HTMLElement && (e.target.matches("input,textarea,select") || e.target.isContentEditable))) return;
      if (e.key !== "j" && e.key !== "k") return;
      if (!changes.length) return;
      const index = changes.findIndex(a => anchorKey(a) === focused);
      const next = e.key === "j" ? Math.min(index + 1, changes.length - 1) : index < 0 ? changes.length - 1 : Math.max(index - 1, 0);
      e.preventDefault(); jump(changes[next]);
    }
    const el = root.current;
    el?.addEventListener("keydown", keydown);
    return () => el?.removeEventListener("keydown", keydown);
  }, [changes, focused]);
  function start(a: DiffAnchor, c?: Comment, endLine?: number) {
    if (draft && body.trim()) {
      setSendError("Save or cancel the current draft before starting another comment.");
      return;
    }
    const text = lineLookup.get(anchorKey(a));
    const current = text === undefined ? a : { ...a, text };
    setSendError("");
    setHideWhitespace(false);
    setDraft({ anchor: current, id: c?.id, endLine: c?.endLine ?? endLine }); setBody(c?.body ?? "");
  }
  function saveComment() {
    if (!draft || !body.trim() || !draftValid) return;
    const c: Comment = { ...draft.anchor, id: draft.id ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`, body: body.trim(), endLine: draft.endLine, rangeText: rangeAt(draft.anchor, draft.endLine) };
    setSaved(prev => ({ ...prev, comments: draft.id ? prev.comments.map(x => x.id === draft.id ? c : x) : [...prev.comments, c] }));
    setDraft(null); setBody("");
  }
  function remove(id: string) { setSaved(prev => ({ ...prev, comments: prev.comments.filter(c => c.id !== id) })); if (draft?.id === id) setDraft(null); }
  async function send(prompt: string, clear = false) {
    if (submitting) return;
    setSubmitting(true); setSendError("");
    try {
      if (await onSendReview(prompt)) {
        if (clear) setSaved(prev => ({ ...prev, comments: [], reviewed: diffSignature, baseline }));
      } else setSendError("Review could not be sent. Your drafts are preserved.");
    } catch { setSendError("Review could not be sent. Your drafts are preserved."); }
    finally { setSubmitting(false); }
  }
  function sendComments() {
    if (!saved.comments.length || staleCount || draft) return;
    void send(["Please address these code review comments:", ...saved.comments.map((c, i) =>
      `${i + 1}. ${c.path} (${c.side} line ${c.line}${c.endLine && c.endLine !== c.line ? `–${c.endLine}` : ""})\nDiff ${diffSignature}\nCode: ${c.rangeText?.join("\n") ?? c.text}\n${c.body}`)].join("\n\n"), true);
  }
  const editor = draft && <div className="dv-editor" data-initial={reviewerInitial?.toUpperCase() || "Y"}>
    <label>Comment on {draft.anchor.path}, {draft.anchor.side} line {draft.anchor.line}
      <span className="dv-range">Through line <select aria-label="End line" value={draft.endLine ?? draft.anchor.line} onChange={e => setDraft({ ...draft, endLine: Number(e.target.value) })}>
        {Array.from({ length: 100 }, (_, i) => draft.anchor.line + i).filter(n => rangeAt(draft.anchor, n)).map(n => <option key={n} value={n}>{n}</option>)}
      </select></span>
      {!draftValid && <small>This line is no longer available. Cancel and select a current line.</small>}
      <textarea onKeyDown={e => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); setDraft(null); setBody(""); setSendError(""); }
        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); saveComment(); }
      }} autoFocus value={body} onChange={e => setBody(e.target.value)} placeholder="Describe the change you recommend…" rows={3} />
    </label>
    <div className="dv-controls"><button type="button" disabled={!body.trim() || !draftValid} onClick={saveComment}>{draft.id ? "Save edit" : "Add comment"}</button>
      <button type="button" onClick={() => { setDraft(null); setBody(""); setSendError(""); }}>Cancel</button></div>
  </div>;
  function commentView(c: Comment) {
    return <div className="dv-note" data-initial={reviewerInitial?.toUpperCase() || "Y"} key={c.id}><div className="dv-note-meta"><strong>You</strong> · Pending · {c.side} line {c.line}{c.endLine && c.endLine !== c.line ? `–${c.endLine}` : ""}{stale(c) ? " · Outdated" : ""}</div>
      <div className="dv-note-body"><MarkdownView text={c.body} /></div>
      <div className="dv-controls">
        <button type="button" disabled={!lineLookup.has(anchorKey(c))} onClick={() => start(c, c)}>Edit</button>
        <button type="button" disabled={submitting || stale(c)} onClick={() => void send(`Explain this code in ${c.path} (${c.side} line ${c.line}) without edits.\n${c.text}\nQuestion: ${c.body}`)}>Ask agent</button><button type="button" onClick={() => remove(c.id)}>Delete</button></div>
    </div>;
  }
  const activePath = selectedPath || target?.path || files[0]?.path;
  const actionContext = activePath ? ` Focus on ${activePath}.` : "";
  const missingTarget = target && !files.some(f => f.path === target.path);
  return <div className="code-review-wrap dv-review" ref={root} tabIndex={0}>
    <div className="dv-review-head">
      <div className="dv-controls">
        <strong>{files.length} {files.length === 1 ? "file" : "files"}</strong>
        <span className="dv-totals"><b>+{files.reduce((n,f) => n + f.additions, 0)}</b> <i>−{files.reduce((n,f) => n + f.deletions, 0)}</i></span>
        <button type="button" onClick={onRefresh} disabled={loading}>{loading ? "Refreshing…" : "Refresh"}</button>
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
      {saved.reviewed && <label className="dv-since"><input type="checkbox" checked={recent} onChange={e => setRecent(e.target.checked)} /> {changedSinceReview ? "Only files changed since last review" : "No changes since last review"}</label>}
      {copyStatus && <small role="status">{copyStatus}</small>}
    </div>
    {missingTarget && <div className="code-review-error" role="status">The requested file {target.path} is not present in the current diff.</div>}
    {error && <div role="alert" className="code-review-error">{error}</div>}
    {sendError && <div role="alert" className="code-review-error">{sendError}</div>}
    {loading && <div role="status" className="code-review-loading">Preparing workspace diff…</div>}
    {!loading && !files.length && <p className="dv-empty-message">{diff ? "No textual tracked changes available." : "Workspace diff unavailable. Refresh to load current changes."}</p>}
    {files.filter(f => !recent || saved.baseline?.[f.path] !== baseline[f.path]).map(file => {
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
        {!isCollapsed && <DiffFileBody file={file} mode={mode} hideWhitespace={hideWhitespace} focused={focused} visibleAnchors={visibleAnchors} onComment={(a: DiffAnchor, end?: number) => start(a, undefined, end)}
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
