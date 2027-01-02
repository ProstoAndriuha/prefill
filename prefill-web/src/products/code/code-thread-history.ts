import { useCallback, useEffect } from "react";
import { codeApi } from "./api";
import { historySnapshot } from "./threadReplay";
import "./code.css";
import type { ShellProps } from "../../../../prefill-notes/apps/notes-web/src/App";
import type { useCodeShellState } from "./code-shell-state";
import type { useCodeWorkspaceLayout } from "./code-workspace-layout";
import { newestThreadFirst } from "./code-app-tools";
type Input = Pick<ShellProps, "me" | "onOpenSecurity"> & ReturnType<typeof useCodeShellState> & ReturnType<typeof useCodeWorkspaceLayout>;
export function useCodeThreadHistory(input: Input) {
 const {
    me,
    view,
    sidebarCollapsed,
    setSidebarCollapsed,
    threads,
    setThreads,
    hasMoreThreads,
    setHasMoreThreads,
    setHistoryLoading,
    setHistoryError,
    historyLoadedRef,
    historyLoadingRef,
    setRepos,
    setProviders,
    setUsage,
    activeId,
    setError,
    replayCache,
    historyRequests,
    timing,
    activeIdRef,
    refreshAll,
  } = input;
const loadMoreThreads = useCallback(async () => {
    const cursor = threads.at(-1);
    if (!cursor || historyLoadingRef.current || !hasMoreThreads) return;
    historyLoadingRef.current = true;
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const page = await codeApi.listThreads(cursor);
      if (page.length === 200 && page.at(-1)?.id === cursor.id) {
        throw new Error("Thread history could not advance. Try loading again.");
      }
      historyLoadedRef.current = true;
      setThreads((previous) => {
        const ids = new Set(previous.map((thread) => thread.id));
        return [...previous, ...page.filter((thread) => !ids.has(thread.id))]
          .sort(newestThreadFirst);
      });
      setHasMoreThreads(page.length === 200);
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : "Could not load more threads.");
    } finally {
      historyLoadingRef.current = false;
      setHistoryLoading(false);
    }
  }, [threads, hasMoreThreads]);

  async function refreshSettings() {
    try {
      const [p, u, rp] = await Promise.all([
        codeApi.listProviders(),
        codeApi.getUsage(),
        codeApi.listRepos(),
      ]);
      setProviders(p);
      setUsage(u);
      setRepos(rp);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load settings");
    }
  }

  useEffect(() => {
    try {
      localStorage.setItem("prefill-code-sidebar", sidebarCollapsed ? "collapsed" : "open");
    } catch {
      // ignore
    }
  }, [sidebarCollapsed]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setSidebarCollapsed((c) => !c);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const prefetchIds = threads.slice(0, 4).map(thread => thread.id).join(",");
  useEffect(() => {
    if (timing.enabled) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        for (const id of prefetchIds.split(",").filter(Boolean)) {
          if (cancelled) return;
          const key = me.user.id + ":" + id;
          if (id === activeId || replayCache.get(key)) continue;
          try {
            const page = await historyRequests.get(id, () => codeApi.threadEvents(id, undefined, undefined, undefined, "low"));
            if (!cancelled && activeIdRef.current !== id && !replayCache.get(key)) replayCache.set(key, historySnapshot(page));
          } catch { /* Prefetch is optional. */ }
        }
      })();
    }, 750);
    return () => { window.clearTimeout(timer); cancelled = true; };
  }, [prefetchIds, activeId, me.user.id, replayCache, historyRequests, timing]);

  useEffect(() => {
    if (view === "settings") void refreshSettings();
  }, [view]);
 return { loadMoreThreads, refreshSettings, prefetchIds };
}
