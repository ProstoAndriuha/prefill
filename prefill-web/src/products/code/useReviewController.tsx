import { useEffect, useMemo, useRef, useState } from "react";
import { anchorKey, type DiffAnchor } from "./DiffViewer";
import { hunkRange, hunkText, orderReviewFiles, parseDiff, type DiffFile, type DiffHunk } from "./diffModel";
import { reviewFingerprint, reviewPrompt } from "./findings";
import { MarkdownView } from "./MarkdownView";
import "./diffViewer.css";
import { ReviewProps, Comment, Draft, readDraft, signature, readSaved, allAnchors } from "./review-tools";
export function useReviewController({ diff, loading, error, onRefresh, onSendReview, threadId, expanded, target, renderFinding, findingKeys, reviewerInitial, findingCounts, onProgress, summary }: ReviewProps) {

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
  const [explorerMode, setExplorerMode] = useState<"tree" | "flat">("tree");
  const [selectedHunks, setSelectedHunks] = useState<Set<string>>(() => new Set());
  const [submitting, setSubmitting] = useState(false);
  const [sendError, setSendError] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const files = useMemo(() => {
    const parsed = parseDiff(diff?.diff ?? "");
    for (const path of Object.keys(diff?.images ?? {})) {
      if (!parsed.some(f => f.path === path)) parsed.push({ path, oldPath: path, additions: 0, deletions: 0, hunks: [], raw: path });
    }
    for (const item of diff?.files ?? []) {
      if (!parsed.some(f => f.path === item.path)) parsed.push({ path: item.path, oldPath: item.path, additions: 0, deletions: 0, hunks: [], raw: item.path + "\n" + item.status });
    }
    return parsed;
  }, [diff]);
  const orderedFiles = useMemo(() => orderReviewFiles(files, findingCounts), [files, findingCounts]);
  const anchors = useMemo(() => allAnchors(files), [files]);
  const renderedAnchors = useMemo(() => allAnchors(orderedFiles, false, hideWhitespace, mode === "split"), [orderedFiles, hideWhitespace, mode]);
  const changes = useMemo(() => allAnchors(orderedFiles, true, hideWhitespace), [orderedFiles, hideWhitespace]);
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
  const viewedCount = files.filter(f => saved.viewed[f.path] === baseline[f.path]).length;
  useEffect(() => { onProgress?.(viewedCount, files.length); }, [onProgress, viewedCount, files.length]);
  const fingerprint = reviewFingerprint(diff?.diff ?? "");
  useEffect(() => { setSelectedHunks(new Set()); }, [diffSignature]);
  const hunkKey = (file: DiffFile, index: number) => JSON.stringify([file.path, index, file.hunks[index]?.header, signature(hunkText(file.hunks[index]))]);
  const selection = files.flatMap(file => file.hunks.flatMap((hunk, index) =>
    selectedHunks.has(hunkKey(file, index)) ? [`${file.path} (${hunkRange(hunk)})`] : []));
  const changedSinceReview = !!saved.reviewed && saved.reviewed !== diffSignature;
  async function copyPath(path: string) {
    try { await navigator.clipboard.writeText(path); setCopyStatus("Path copied."); }
    catch { setCopyStatus("Unable to copy path."); }
  }
  async function copyDiff() {
    try { await navigator.clipboard.writeText(diff?.diff ?? ""); setCopyStatus("Diff copied."); }
    catch { setCopyStatus("Unable to copy diff."); }
  }
  function jump(a: DiffAnchor) {
    if (mode === "unified" && a.side === "old") {
      const line = files.find(f => f.path === a.path)?.hunks.flatMap(h => h.lines)
        .find(l => l.kind === "context" && l.oldLine === a.line);
      if (line?.newLine !== undefined) a = { ...a, side: "new", line: line.newLine };
    }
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
    if (a) { setHideWhitespace(false); jump(a); }
    else Array.from(root.current?.querySelectorAll<HTMLElement>("[data-file]") ?? []).find(el => el.dataset.file === target.path)?.scrollIntoView({ block: "start" });
    // A new nonce explicitly requests navigation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.nonce, files]);
  useEffect(() => {
    function keydown(e: KeyboardEvent) {
      if (e.altKey || e.ctrlKey || e.metaKey || (e.target instanceof HTMLElement && (e.target.matches("input,textarea,select") || e.target.isContentEditable))) return;
      if (!["j", "k", "ArrowDown", "ArrowUp"].includes(e.key)) return;
      if (e.key.startsWith("Arrow") && !(e.target instanceof HTMLElement && e.target.closest("[data-anchor]"))) return;
      if (!changes.length) return;
      const index = changes.findIndex(a => anchorKey(a) === focused);
      const forward = e.key === "j" || e.key === "ArrowDown";
      let next = forward ? Math.min(index + 1, changes.length - 1) : index < 0 ? changes.length - 1 : Math.max(index - 1, 0);
      if (index < 0 && focused) {
        const positions = new Map(renderedAnchors.map((a, i) => [anchorKey(a), i]));
        const position = positions.get(focused);
        if (position !== undefined) {
          const candidates = changes.map((a, i) => ({ i, position: positions.get(anchorKey(a)) ?? -1 }))
            .filter(c => forward ? c.position > position : c.position >= 0 && c.position < position);
          if (candidates.length) next = forward ? candidates[0].i : candidates[candidates.length - 1].i;
          else return;
        }
      }
      e.preventDefault(); jump(changes[next]);
    }
    const el = root.current;
    el?.addEventListener("keydown", keydown);
    return () => el?.removeEventListener("keydown", keydown);
  }, [changes, focused, renderedAnchors]);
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
    jump(draft.anchor);
  }
  function cancelComment() {
    const anchor = draft?.anchor;
    setDraft(null); setBody(""); setSendError("");
    if (anchor && lineLookup.has(anchorKey(anchor))) jump(anchor);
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
  function requestReview(scope: string) {
    void send(reviewPrompt(["correctness", "security", "regressions"], fingerprint, scope));
  }
  function navigateFile(path: string) {
    setRecent(false); setSelectedPath(path);
    setCollapsed(prev => { const next = new Set(prev); next.delete(path); return next; });
    requestAnimationFrame(() => {
      Array.from(root.current?.querySelectorAll<HTMLElement>("[data-file]") ?? [])
        .find(el => el.dataset.file === path)?.scrollIntoView({ block: "start" });
    });
  }
  function hunkActions(file: DiffFile, hunk: DiffHunk, index: number) {
    const key = hunkKey(file, index);
    const context = `${file.path} ${hunk.header}\n${hunkText(hunk)}`;
    const line = hunk.lines.find(l => l.kind !== "context");
    const anchor: DiffAnchor | undefined = line && (line.kind === "del" && line.oldLine !== undefined
      ? { path: file.path, side: "old", line: line.oldLine, text: line.text }
      : line.newLine !== undefined ? { path: file.path, side: "new", line: line.newLine, text: line.text } : undefined);
    return <div className="dv-hunk-actions">
      <label><input type="checkbox" checked={selectedHunks.has(key)} onChange={e => {
        const checked = e.target.checked;
        setSelectedHunks(prev => { const next = new Set(prev); if (checked) next.add(key); else next.delete(key); return next; });
      }} /> Select hunk</label>
      <button type="button" disabled={submitting} onClick={() => void send(`Explain this hunk without editing files.\n${context}`)}>Explain</button>
      <button type="button" disabled={!anchor} onClick={() => anchor && start(anchor)}>Comment</button>
      <button type="button" disabled={submitting} onClick={() => {
        const request = window.prompt("What change should the agent make to this hunk?");
        if (request?.trim()) void send(`Please make this change to the indicated hunk: ${request.trim()}\n${context}`);
      }}>Request change</button>
      <button type="button" disabled={submitting} onClick={() => {
        if (window.confirm(`Revert this hunk in ${file.path}? The agent will be asked to undo these changes.`))
          void send(`Revert only the following hunk, preserving all other changes. Check the current diff before editing.\n${context}`);
      }}>Revert</button>
    </div>;
  }
  function explorerFile(file: DiffFile, label: string) {
    const viewed = saved.viewed[file.path] === baseline[file.path];
    return <button type="button" className="dv-explorer-file" aria-current={activePath === file.path ? "true" : undefined}
      onClick={() => navigateFile(file.path)} title={file.path}>
      <span aria-label={viewed ? "Viewed" : "Not viewed"}>{viewed ? "✓" : "○"}</span>
      <span className="dv-explorer-name">{label}</span>
      {!!findingCounts?.[file.path] && <span className="dv-finding-count">{findingCounts[file.path]} findings</span>}
    </button>;
  }
  const editor = draft && <div className="dv-editor" data-initial={reviewerInitial?.toUpperCase() || "Y"}>
    <label>Comment on {draft.anchor.path}, {draft.anchor.side} line {draft.anchor.line}
      <span className="dv-range">Through line <select aria-label="End line" value={draft.endLine ?? draft.anchor.line} onChange={e => setDraft({ ...draft, endLine: Number(e.target.value) })}>
        {Array.from({ length: 100 }, (_, i) => draft.anchor.line + i).filter(n => rangeAt(draft.anchor, n)).map(n => <option key={n} value={n}>{n}</option>)}
      </select></span>
      {!draftValid && <small>This line is no longer available. Cancel and select a current line.</small>}
      <textarea onKeyDown={e => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); cancelComment(); }
        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); saveComment(); }
      }} autoFocus value={body} onChange={e => setBody(e.target.value)} placeholder="Describe the change you recommend…" rows={3} />
    </label>
    <div className="dv-controls"><button type="button" disabled={!body.trim() || !draftValid} onClick={saveComment}>{draft.id ? "Save edit" : "Add comment"}</button>
      <button type="button" onClick={cancelComment}>Cancel</button></div>
  </div>;
  function commentView(c: Comment) {
    return <div className="dv-note" data-initial={reviewerInitial?.toUpperCase() || "Y"} key={c.id}><div className="dv-note-meta"><strong>You</strong> · Pending · {c.side} line {c.line}{c.endLine && c.endLine !== c.line ? `–${c.endLine}` : ""}{stale(c) ? " · Outdated" : ""}</div>
      <div className="dv-note-body"><MarkdownView text={c.body} /></div>
      <div className="dv-controls">
        <button type="button" disabled={!lineLookup.has(anchorKey(c))} onClick={() => start(c, c)}>Edit</button>
        <button type="button" disabled={submitting || stale(c)} onClick={() => void send(`Explain this code in ${c.path} (${c.side} line ${c.line}) without edits.\n${c.text}\nQuestion: ${c.body}`)}>Ask agent</button><button type="button" onClick={() => remove(c.id)}>Delete</button></div>
    </div>;
  }
  const activePath = selectedPath || target?.path || orderedFiles[0]?.path;
  const availableAnchors = renderedAnchors.filter(a => !collapsed.has(a.path) && (!recent || saved.baseline?.[a.path] !== baseline[a.path]));
  const availableKeys = new Set(availableAnchors.map(anchorKey));
  const tabAnchor = availableKeys.has(focused) ? focused :
    availableAnchors.length ? anchorKey(changes.find(a => availableKeys.has(anchorKey(a))) ?? availableAnchors[0]) : undefined;
  const actionContext = activePath ? ` Focus on ${activePath}.` : "";
  const missingTarget = target && !files.some(f => f.path === target.path);

 return {
    diff, loading, error, onRefresh, onSendReview, threadId, expanded, target, renderFinding,
    findingKeys, reviewerInitial, findingCounts, onProgress, summary, storageKey, saved,
    setSaved, recent, setRecent, mode, setMode, hideWhitespace, setHideWhitespace, collapsed,
    setCollapsed, draft, setDraft, body, setBody, copyStatus, setCopyStatus, focused,
    setFocused, selectedPath, setSelectedPath, explorerMode, setExplorerMode, selectedHunks,
    setSelectedHunks, submitting, setSubmitting, sendError, setSendError, root, files,
    orderedFiles, anchors, renderedAnchors, changes, lineLookup, rangeAt, stale, draftValid,
    staleCount, visibleAnchors, baseline, diffSignature, viewedCount, fingerprint, hunkKey,
    selection, changedSinceReview, copyPath, copyDiff, jump, start, saveComment, cancelComment,
    remove, send, sendComments, requestReview, navigateFile, hunkActions, explorerFile, editor,
    commentView, activePath, availableAnchors, availableKeys, tabAnchor, actionContext,
    missingTarget,
  };
}
