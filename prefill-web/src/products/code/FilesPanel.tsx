import { ChevronDown } from "../../shared/ChevronDown";
import { useEffect, useRef, useState } from "react";
import { EditorState, Compartment } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, defaultHighlightStyle, LanguageDescription, syntaxHighlighting } from "@codemirror/language";
import { oneDarkHighlightStyle } from "@codemirror/theme-one-dark";
import { languages } from "@codemirror/language-data";
import { workspaceFiles } from "./workspaceFilesApi";
import type { WorkspaceEntry } from "./workspaceFilesApi";
import "./files.css";
export { searchFiles } from "./workspaceFilesApi";

type Props = {
  threadId: string; path?: string; line?: number; visible: boolean;
  onOpen: (path: string, line?: number) => void; onAsk: (text: string) => void;
  onSaved: () => void; onDirty: (dirty: boolean) => void;
};
type Draft = {original: string; content: string};
const drafts = new Map<string, Map<string, Draft>>();
function threadDrafts(thread: string) {
  let data = drafts.get(thread);
  if (!data) {
    data = new Map();
    try {
      const stored = JSON.parse(sessionStorage.getItem("prefill-file-drafts:" + thread) ?? "[]") as [string, Draft][];
      data = new Map(stored.filter(([path, d]) => typeof path === "string" && typeof d.original === "string" && typeof d.content === "string"));
    } catch { /* Session storage may be unavailable. */ }
    drafts.set(thread, data);
  }
  return data;
}
function setDraft(thread: string, path: string, draft?: Draft) {
  const data = threadDrafts(thread);
  if (draft && draft.content !== draft.original) data.set(path, draft);
  else data.delete(path);
  try { sessionStorage.setItem("prefill-file-drafts:" + thread, JSON.stringify([...data])); } catch { /* Memory cache remains available. */ }
  return data.size > 0;
}
export function discardDraft(threadId: string, path: string) {
  return setDraft(threadId, path);
}
function errorText(error: unknown) { return error instanceof Error ? error.message : "Workspace request failed"; }

function FileEditor({threadId, path, line, onAsk, onSaved, onDirty, onBrowse}: Omit<Props, "visible" | "onOpen"> & {path: string; onBrowse: () => void}) {
  const host = useRef<HTMLDivElement>(null);
  const mounted = useRef(false);
  const view = useRef<EditorView | null>(null);
  const callbacks = useRef({onAsk, onSaved, onDirty});
  callbacks.current = {onAsk, onSaved, onDirty};
  const original = useRef("");
  const [loaded, setLoaded] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [selection, setSelection] = useState(false);
  const [reload, setReload] = useState(0);
  const saveRef = useRef<() => void>(() => {});
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    let cancelled = false;
    let editor: EditorView | undefined;
    const language = new Compartment();
    const palette = new Compartment();
    const highlighting = () => syntaxHighlighting(
      document.documentElement.matches('[data-theme="dark"],[data-theme="terminal"],[data-theme="nord"]')
        ? oneDarkHighlightStyle : defaultHighlightStyle, {fallback: true});
    const observer = new MutationObserver(() => editor?.dispatch({effects: palette.reconfigure(highlighting())}));
    observer.observe(document.documentElement, {attributes: true, attributeFilter: ["data-theme"]});
    setLoaded(false);
    setError("");
    const cached = threadDrafts(threadId).get(path);
    const read = cached ? Promise.resolve({content: cached.content}) : workspaceFiles.read(threadId, path);
    void read.then(({content}) => {
      if (cancelled || !host.current) return;
      original.current = cached?.original ?? content;
      setDirty(content !== original.current);
      const initialLine = Math.max(1, Math.min(line ?? 1, content.split("\n").length));
      const offset = content.split("\n").slice(0, initialLine - 1).reduce((n, s) => n + s.length + 1, 0);
      editor = new EditorView({
        parent: host.current,
        state: EditorState.create({doc: content, selection: {anchor: offset}, extensions: [
          lineNumbers(), highlightActiveLine(), highlightActiveLineGutter(), drawSelection(), history(), bracketMatching(),
          palette.of(highlighting()), language.of([]),
          keymap.of([{key: "Mod-s", run: () => { saveRef.current(); return true; }}, ...defaultKeymap, ...historyKeymap, indentWithTab]),
          EditorView.updateListener.of(update => {
            if (update.docChanged) {
              const next = update.state.doc.toString();
              setDirty(next !== original.current);
              setDraft(threadId, path, {original: original.current, content: next});
              callbacks.current.onDirty(next !== original.current);
            }
            if (update.selectionSet || update.docChanged) setSelection(!update.state.selection.main.empty);
          }),
        ]}),
      });
      view.current = editor;
      setLoaded(true);
      if (initialLine > 1) editor.dispatch({effects: EditorView.scrollIntoView(offset, {y: "center"})});
      const description = LanguageDescription.matchFilename(languages, path);
      if (description) void description.load().then(extension => {
        if (!cancelled && editor) editor.dispatch({effects: language.reconfigure(extension)});
      }).catch(() => {});
    }).catch(err => { if (!cancelled) setError(errorText(err)); });
    return () => { cancelled = true; observer.disconnect(); editor?.destroy(); if (view.current === editor) view.current = null; };
  }, [threadId, path, reload]);
  useEffect(() => {
    const editor = view.current;
    if (!editor || !line || line < 1) return;
    const target = editor.state.doc.line(Math.min(line, editor.state.doc.lines));
    editor.dispatch({selection: {anchor: target.from}, effects: EditorView.scrollIntoView(target.from, {y: "center"})});
  }, [line, loaded]);
  function save() {
    const editor = view.current;
    if (!editor || saving) return;
    const content = editor.state.doc.toString();
    const expected = original.current;
    if (content === expected) return;
    setSaving(true);
    setError("");
    void workspaceFiles.save(threadId, path, content, expected).then(() => {
      if (!mounted.current) {
        const latest = threadDrafts(threadId).get(path)?.content ?? content;
        setDraft(threadId, path, {original: content, content: latest});
        return;
      }
      original.current = content;
      const latest = view.current?.state.doc.toString() ?? content;
      setDirty(latest !== content);
      setDraft(threadId, path, {original: content, content: latest});
      callbacks.current.onDirty(latest !== content);
      callbacks.current.onSaved();
    }).catch(err => { if (mounted.current) setError(errorText(err)); }).finally(() => { if (mounted.current) setSaving(false); });
  }
  saveRef.current = save;
  function ask(change: boolean) {
    const editor = view.current;
    if (!editor) return;
    const {from, to} = editor.state.selection.main;
    const code = editor.state.sliceDoc(from, to);
    const start = editor.state.doc.lineAt(from).number;
    const end = editor.state.doc.lineAt(to).number;
    onAsk((change ? "Change the selected code in " : "Explain the selected code in ") + path + ":" + start + "-" + end +
      ".\nSelected code:\n" + code + (change ? "\nDescribe the change needed, then implement it." : "\nDo not edit files."));
  }
  function reloadFile() {
    if (dirty && !window.confirm("Discard the unsaved draft and reload this file?")) return;
    setDraft(threadId, path);
    callbacks.current.onDirty(false);
    setDirty(false);
    setReload(n => n + 1);
  }
  return <section className="code-file-editor">
    <div className="code-file-toolbar">
      <button className="code-file-browse code-btn" onClick={onBrowse}>Files</button>
      <span className="code-file-path" title={path}>{path}</span>
      {selection && <button className="code-btn" onClick={() => ask(false)}>Ask</button>}
      {selection && <button className="code-btn" onClick={() => ask(true)}>Change</button>}
      <button className="code-btn" disabled={!loaded || !dirty || saving} onClick={save}>{saving ? "Saving…" : "Save"}</button>
      <button className="code-turn-action" onClick={reloadFile} disabled={saving}>Reload</button>
    </div>
    {error && <p className="code-files-error" role="alert">{error}</p>}
    {!loaded && !error && <p role="status">Loading file…</p>}
    <div className="code-file-editor-host" ref={host} />
  </section>;
}

export function FilesPanel({threadId, path, line, visible, onOpen, onAsk, onSaved, onDirty}: Props) {
  const [query, setQuery] = useState("");
  const [entries, setEntries] = useState<WorkspaceEntry[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [revision, setRevision] = useState(0);
  const [browsing, setBrowsing] = useState(false);
  const dirtyCallback = useRef(onDirty);
  dirtyCallback.current = onDirty;
  useEffect(() => {
    dirtyCallback.current(!!path && threadDrafts(threadId).has(path));
    setBrowsing(false);
  }, [threadId, path]);
  useEffect(() => {
    let cancelled = false;
    if (!visible || !threadId) return;
    setLoading(true);
    setError("");
    const timer = window.setTimeout(() => {
      void workspaceFiles.list(threadId, query.trim()).then(data => {
        if (!cancelled) setEntries(data);
      }).catch(err => { if (!cancelled) { setError(errorText(err)); setEntries([]); } })
        .finally(() => { if (!cancelled) setLoading(false); });
    }, query ? 180 : 0);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [threadId, query, visible, revision]);
  useEffect(() => {
    if (!path) return;
    const parts = path.split("/");
    setExpanded(old => {
      const next = new Set(old);
      for (let i = 1; i < parts.length; i++) next.add(parts.slice(0, i).join("/"));
      return next;
    });
  }, [path, threadId]);
  function toggle(path: string) {
    setExpanded(old => { const next = new Set(old); if (next.has(path)) next.delete(path); else next.add(path); return next; });
  }
  const shown = entries.filter(e => {
    if (query.trim()) return !e.directory;
    const parts = e.path.split("/");
    for (let i = 1; i < parts.length; i++) if (!expanded.has(parts.slice(0, i).join("/"))) return false;
    return true;
  });
  return <div className={"code-files-panel" + (path ? " has-file" : "") + (browsing ? " browsing" : "")} hidden={!visible}>
    <aside className="code-files-tree">
      <div className="code-files-heading"><strong>Files</strong>
        {browsing && path && <button className="code-turn-action" onClick={() => setBrowsing(false)}>Back to file</button>}
        <button className="code-turn-action" onClick={() => setRevision(n => n + 1)}>Refresh</button>
      </div>
      <input aria-label="Search workspace files" placeholder="Search files…" value={query} onChange={e => setQuery(e.target.value)} />
      {error && <p className="code-files-error" role="alert">{error}</p>}
      {loading && <small role="status">Loading files…</small>}
      <div className="code-files-list">{shown.map(e => <button key={e.path} className={"code-file-entry" + (path === e.path ? " selected" : "")}
        style={{paddingLeft: query ? 8 : 8 + e.path.split("/").length * 12}} title={e.path}
        onClick={() => { if (e.directory) toggle(e.path); else { setBrowsing(false); onOpen(e.path); } }}>
        <span aria-hidden="true">{e.directory ? <ChevronDown style={{ rotate: expanded.has(e.path) ? "0deg" : "-90deg" }} /> : "·"}</span>
        <span className="code-file-name">{query ? e.path : e.path.split("/").at(-1)}</span>
        {threadDrafts(threadId).has(e.path) ? <small>●</small> : e.status && <small>{e.status.trim()}</small>}
      </button>)}</div>
      {!loading && !error && !shown.length && <small>No matching files.</small>}
    </aside>
    {path ? <FileEditor key={threadId + ":" + path} threadId={threadId} path={path} line={line} onAsk={onAsk} onBrowse={() => setBrowsing(true)}
      onDirty={onDirty} onSaved={() => { setRevision(n => n + 1); onSaved(); }} /> :
      <div className="code-files-empty">Select a file to inspect or edit it.</div>}
  </div>;
}
