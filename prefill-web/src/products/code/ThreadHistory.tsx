import { useEffect, useMemo, useState } from "react";
import type { RepoRow, ThreadRow } from "./api";
import { repoKey } from "./repoNames";

export function ThreadHistory({
  threads, repos, activeId, activePromptText, selected, loaded, onSelect, hasMore, loadingMore, error, onLoadMore,
}: {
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
}) {
  const [query, setQuery] = useState("");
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
    return Array.from(result.entries());
  }, [threads, repos, query, activeId, activePromptText]);
  const count = groups.reduce((sum, [, group]) => sum + group.threads.length, 0);

  return <>
    <div className="code-history-search">
      <label className="code-history-search-field">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 5 5" />
        </svg>
        <input type="search" placeholder="Search threads" aria-label="Search titles, repositories, branches and current thread messages" title="Search titles, repositories, branches and messages in the current thread" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
    </div>
    <div className="code-sidebar-caption"><span>Threads</span><span aria-live="polite">{query ? `${count} / ${threads.length}` : threads.length}</span></div>
    <div className="code-thread-list">
      {groups.map(([key, group]) => {
        const expanded = !!query.trim() || !collapsed.has(key);
        return <section className="code-history-group" key={key}>
          <button type="button" className="code-history-group-toggle" aria-expanded={expanded} onClick={() => {
            setCollapsed((previous) => {
              const next = new Set(previous);
              if (next.has(key)) next.delete(key); else next.add(key);
              return next;
            });
          }} disabled={!!query.trim()}>
            <span className="code-history-chevron" aria-hidden="true">{expanded ? "⌄" : "›"}</span>
            <span className="code-history-group-name">{group.name}</span>
            <span className="code-history-count">{group.threads.length}</span>
          </button>
          {expanded && <div className="code-history-threads">
            {group.threads.map((thread) => <button key={thread.id} type="button"
              className={`code-thread-item${thread.id === activeId && selected ? " is-active" : ""}`}
              aria-current={thread.id === activeId && selected ? "page" : undefined}
              onClick={() => onSelect(thread.id)}>
              <div className="code-thread-title">{thread.title}</div>
              <div className="code-thread-meta">
                <span className={`code-thread-state ${thread.agent_state}`}>{thread.agent_state}</span>
                <span>{thread.runner_mode === "agent37" ? "cloud" : "local"}</span>
              </div>
            </button>)}
          </div>}
        </section>;
      })}
      {loaded && !threads.length && <div className="code-sidebar-empty">No threads yet. Start a thread or open the setup guide.</div>}
      {loaded && !!threads.length && count === 0 && !loadingMore && !hasMore && <div className="code-sidebar-empty">No matching threads. Try a different search.</div>}
      {loadingMore && <div className="code-sidebar-empty" role="status">Loading more threads…</div>}
      {error && <div className="code-sidebar-empty" role="alert">{error}</div>}
      {hasMore && !loadingMore && <button type="button" className="code-history-more" onClick={onLoadMore}>{error ? "Retry loading" : "Load more threads"}</button>}
    </div>
  </>;
}
