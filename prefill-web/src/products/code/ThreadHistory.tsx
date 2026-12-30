import { CodeIcon } from "./CodeIcon";
import { useEffect, useMemo, useState } from "react";
import type { RepoRow, ThreadRow } from "./api";
import { repoKey } from "./repoNames";

function threadAge(date: string) {
  const minutes = Math.floor((Date.now() - Date.parse(date)) / 60000);
  if (minutes < 1) return "now";
  if (minutes < 60) return minutes + "m";
  if (minutes < 1440) return Math.floor(minutes / 60) + "h";
  if (minutes < 10080) return Math.floor(minutes / 1440) + "d";
  return new Date(date).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function ThreadHistory({
  creating, onNewThread, threads, repos, activeId, activePromptText, selected, loaded, onSelect, hasMore, loadingMore, error, onLoadMore, onRenameThread, onDeleteThread, onDeleteProject,
}: {
  creating: boolean;
  onNewThread: (repo: RepoRow) => void;
  threads: ThreadRow[];
  repos: RepoRow[];
  activeId: string | null;
  activePromptText: string;
  selected: boolean;
  loaded: boolean;
  onSelect: (id: string) => void;
  hasMore: boolean;
  loadingMore: boolean;
  error: string | null;
  onLoadMore: () => void;
  onRenameThread: (id: string, title: string) => Promise<void>;
  onDeleteThread: (thread: ThreadRow) => void;
  onDeleteProject: (name: string | null) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    document.addEventListener("click", close);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("click", close); document.removeEventListener("keydown", key); };
  }, [menu]);
  const [query, setQuery] = useState("");
  const [searchCollapsed, setSearchCollapsed] = useState<Set<string>>(() => new Set());
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    if (query.trim() && hasMore && !loadingMore && !error) onLoadMore();
  }, [query, hasMore, loadingMore, error, onLoadMore]);
  const groups = useMemo(() => {
    const names = new Map(repos.map((repo) => [repo.id, repo.full_name]));
    const term = query.trim().toLocaleLowerCase();
    const result = new Map<string, { name: string; threads: ThreadRow[] }>();
    for (const thread of threads) {
      const name = thread.repo_id ? names.get(thread.repo_id) ?? "Repository" : "No repository";
      const key = thread.repo_id ? (names.has(thread.repo_id) ? `repo:${repoKey(name)}` : `id:${thread.repo_id}`) : "__none__";
      if (term && ![thread.title, name, thread.branch_name, thread.base_branch, thread.id === activeId ? activePromptText : ""].some((part) => part?.toLocaleLowerCase().includes(term))) continue;
      const group = result.get(key) ?? { name, threads: [] };
      group.threads.push(thread);
      result.set(key, group);
    }
    for (const repo of repos) {
      const key = `repo:${repoKey(repo.full_name)}`;
      if (!result.has(key) && (!term || repo.full_name.toLocaleLowerCase().includes(term))) {
        result.set(key, { name: repo.full_name, threads: [] });
      }
    }
    return Array.from(result.entries());
  }, [threads, repos, query, activeId, activePromptText]);
  const count = groups.reduce((sum, [, group]) => sum + group.threads.length, 0);

  return <>
    <div className="code-history-search">
      <label className="code-history-search-field">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 5 5" />
        </svg>
        <input type="search" placeholder="Search threads" aria-label="Search titles, repositories, branches and current thread messages" title="Search titles, repositories, branches and messages in the current thread" value={query} onChange={(event) => { setQuery(event.target.value); setSearchCollapsed(new Set()); }} />
      </label>
    </div>
    <div className="code-sidebar-caption"><span>Projects</span><span aria-live="polite">{query ? `${count} / ${threads.length}` : groups.length}</span></div>
    <div className="code-thread-list">
      {groups.map(([key, group]) => {
        const project = key.startsWith("repo:") ? repos.find(repo => key === "repo:" + repoKey(repo.full_name)) : undefined;
        const expanded = !(query.trim() ? searchCollapsed : collapsed).has(key);
        const toggle = query.trim() ? setSearchCollapsed : setCollapsed;
        return <section className="code-history-group" key={key}>
          <div className="code-history-row" onContextMenu={(event) => { event.preventDefault(); setMenu(key); }}>
          <button type="button" className="code-history-group-toggle" aria-expanded={expanded} onClick={() => {
            toggle((previous) => {
              const next = new Set(previous);
              if (next.has(key)) next.delete(key); else next.add(key);
              return next;
            });
          }} title={group.name}>
            <span className="code-history-chevron" aria-hidden="true"><CodeIcon name="chevron" size={14} /></span>
            <span className="code-history-group-name">{group.name}</span>

          </button>
          {project && <button type="button" className="code-history-menu-trigger code-project-add"
            title={`New thread in ${group.name}`} aria-label={`New thread in ${group.name}`} disabled={creating}
            onClick={() => {
              setQuery("");
              setCollapsed(previous => { const next = new Set(previous); next.delete(key); return next; });
              onNewThread(project);
            }}><CodeIcon name="plus" size={16} /></button>}
          <div className="code-history-menu-wrap">
            <button type="button" className="code-history-menu-trigger" aria-label={`Actions for ${group.name}`} aria-expanded={menu === key} onClick={(event) => { event.stopPropagation(); setMenu(menu === key ? null : key); }}><CodeIcon name="more" size={17} /></button>
            {menu === key && <div className="code-history-menu">
              <button type="button" onClick={() => { setMenu(null); onDeleteProject(key === "__none__" ? null : group.name); }}>{key === "__none__" ? "Delete thread history" : "Delete project"}</button>
            </div>}
          </div>
          </div>
          {expanded && <div className="code-history-threads">
            {!group.threads.length && <span className="code-project-empty">No threads yet</span>}
            {group.threads.map((thread) => editing === thread.id
              ? <RenameThread key={thread.id} thread={thread} save={onRenameThread} close={() => setEditing(current => current === thread.id ? null : current)} />
              : <div className="code-history-row" key={thread.id} onContextMenu={(event) => { event.preventDefault(); setMenu(thread.id); }}>
              <button type="button"
              className={`code-thread-item${thread.id === activeId && selected ? " is-active" : ""}`}
              aria-current={thread.id === activeId && selected ? "page" : undefined}
              onClick={() => onSelect(thread.id)}>
              <span className={`code-thread-state ${thread.agent_state}`} title={thread.agent_state.replaceAll("_", " ")} aria-label={thread.agent_state.replaceAll("_", " ")} />
              <span className="code-thread-title" title={thread.title}>{thread.title}</span>
              <time dateTime={thread.updated_at} title={new Date(thread.updated_at).toLocaleString()}>
                {thread.runner_mode === "local" ? "Archive" : threadAge(thread.updated_at)}
              </time>
            </button>
              <div className="code-history-menu-wrap">
                <button type="button" className="code-history-menu-trigger" aria-label={`Actions for ${thread.title}`} aria-expanded={menu === thread.id} onClick={(event) => { event.stopPropagation(); setMenu(menu === thread.id ? null : thread.id); }}><CodeIcon name="more" size={17} /></button>
                {menu === thread.id && <div className="code-history-menu">
                  <button type="button" className="code-rename-action" onClick={() => { setMenu(null); setEditing(thread.id); }}>Rename thread</button>
                  <button type="button" onClick={() => { setMenu(null); onDeleteThread(thread); }}>Delete thread</button>
                </div>}
              </div>
            </div>)}
          </div>}
        </section>;
      })}
      {loaded && !threads.length && !groups.length && <div className="code-sidebar-empty">No threads yet. Start a thread or open the setup guide.</div>}
      {loaded && !!query.trim() && !groups.length && !!threads.length && count === 0 && !loadingMore && !hasMore && <div className="code-sidebar-empty">No matching threads. Try a different search.</div>}
      {loadingMore && <div className="code-sidebar-empty" role="status">Loading more threads…</div>}
      {error && <div className="code-sidebar-empty" role="alert">{error}</div>}
      {hasMore && !loadingMore && <button type="button" className="code-history-more" onClick={onLoadMore}>{error ? "Retry loading" : "Load more threads"}</button>}
    </div>
  </>;
}

function RenameThread({ thread, save, close }: {
  thread: ThreadRow;
  save: (id: string, title: string) => Promise<void>;
  close: () => void;
}) {
  const [title, setTitle] = useState(thread.title);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  return <form className="code-rename" onKeyDown={event => {
    if (event.key === "Escape" && !saving) { event.stopPropagation(); close(); }
  }} onSubmit={async event => {
    event.preventDefault();
    const next = title.trim();
    if (!next || saving) return;
    if (next === thread.title) return close();
    setSaving(true);
    setFailed(false);
    try {
      await save(thread.id, next);
      close();
    } catch {
      setSaving(false);
      setFailed(true);
    }
  }}>
    <input className="code-input" aria-label="Thread title" autoFocus onFocus={e => e.target.select()}
      maxLength={100} value={title} onChange={e => setTitle(e.target.value)} disabled={saving} />
    {failed && <small role="alert">Couldn’t rename thread. Try again.</small>}
    <button type="button" disabled={saving} onClick={close}>Cancel</button>
    <button type="submit" disabled={saving || !title.trim()}>{saving ? "Saving…" : "Save"}</button>
  </form>;
}
