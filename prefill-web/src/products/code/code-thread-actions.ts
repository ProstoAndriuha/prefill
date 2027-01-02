import { useEffect } from "react";
import { codeApi, type RepoRow, type ThreadRow } from "./api";
import { cleanRepoName, findSavedRepo, newLocalRepoId } from "./repoNames";
import "./code.css";
import type { ShellProps } from "../../../../prefill-notes/apps/notes-web/src/App";
import type { useCodeShellState } from "./code-shell-state";
import type { useCodeWorkspaceLayout } from "./code-workspace-layout";
import type { useCodeThreadHistory } from "./code-thread-history";
import type { useCodeLiveConnection } from "./code-live-connection";
import type { useCodePromptDelivery } from "./code-prompt-delivery";
import { friendlyError } from "./code-app-tools";
type Input = Pick<ShellProps, "me" | "onOpenSecurity"> & ReturnType<typeof useCodeShellState> & ReturnType<typeof useCodeWorkspaceLayout> & ReturnType<typeof useCodeThreadHistory> & ReturnType<typeof useCodeLiveConnection> & ReturnType<typeof useCodePromptDelivery>;
export function useCodeThreadActions(input: Input) {
 const {
    setView,
    setMobilePane,
    threads,
    setThreads,
    deleteTarget,
    setDeleteTarget,
    deleteBusy,
    setDeleteBusy,
    setDeleteError,
    diskRecovery,
    setDiskRecovery,
    savingCleanup,
    setSavingCleanup,
    setRecoveryThreads,
    hasMoreThreads,
    repos,
    setRepos,
    setActiveId,
    setError,
    setShowNewModal,
    newWeight,
    maxWeight,
    diskUsage,
    retentionHours,
    temporaryWorkspace,
    setTemporaryWorkspace,
    newRepoSlug,
    newBranch,
    newProvider,
    newModel,
    newEffort,
    newPrompt,
    setNewPrompt,
    newTitle,
    setNewTitle,
    setCreating,
    composerRef,
    queuedPromptRef,
    activeIdRef,
    refreshAll,
    allThreadsForActions,
    openDiskRecovery,
  } = input;
async function confirmDelete() {
    if (!deleteTarget || deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError(null);
    const removed: string[] = [];
    const failed: string[] = [];
    let failure = "";
    for (const id of deleteTarget.ids) {
      try { await codeApi.deleteThread(id); removed.push(id); }
      catch (err) { failed.push(id); failure = err instanceof Error && err.message.includes("compute_still_running")
        ? "The workspace is still running. Wait for it to sleep, then retry."
        : err instanceof Error ? err.message : "Deletion failed."; }
    }
    const removedIds = new Set(removed);
    setThreads((previous) => previous.filter((thread) => !removedIds.has(thread.id)));
    setRecoveryThreads((previous) => previous.filter((thread) => !removedIds.has(thread.id)));
    const deletedActive = activeIdRef.current && removedIds.has(activeIdRef.current);
    if (deletedActive) {
      setActiveId(null);
      setView("threads");
    }
    if (failed.length) {
      setDeleteTarget({ ...deleteTarget, ids: failed });
      setDeleteError(`${removed.length ? `Deleted ${removed.length}. ` : ""}Could not delete ${failed.length} thread(s). ${failure}`);
    } else if (deleteTarget.project && deleteTarget.repoIds?.length) {
      const removedRepos = new Set<string>();
      const failedRepos: string[] = [];
      for (const id of deleteTarget.repoIds) {
        try { await codeApi.deleteRepo(id); removedRepos.add(id); }
        catch (err) {
          failedRepos.push(id);
          failure = err instanceof Error && err.message.includes("project_has_threads")
            ? "The project has new linked threads. Close this dialog and try again."
            : err instanceof Error ? err.message : "Could not remove saved project.";
        }
      }
      setRepos((previous) => previous.filter((repo) => !removedRepos.has(repo.id)));
      if (failedRepos.length) {
        setDeleteTarget({ ...deleteTarget, ids: [], repoIds: failedRepos });
        setDeleteError(`Threads deleted. Could not remove the saved project. ${failure}`);
      } else setDeleteTarget(null);
    } else setDeleteTarget(null);
    if (deletedActive) void refreshAll();
    setDeleteBusy(false);
  }

  async function changeCleanup(thread: ThreadRow) {
    if (savingCleanup || !diskUsage) return;
    const enabled = !thread.compute_auto_delete;
    if (enabled && !window.confirm(`Enable automatic cleanup for “${thread.title}” after ${retentionHours / 24} days asleep? This permanently deletes workspace files, including unpushed changes. Thread history stays available.`)) return;
    setSavingCleanup(thread.id);
    setDeleteError(null);
    try {
      const updated = await codeApi.setCleanup(thread.id, enabled);
      const apply = (rows: ThreadRow[]) => rows.map(row => row.id === thread.id ? {
        ...row, compute_auto_delete: updated.compute_auto_delete, compute_expires_at: updated.compute_expires_at,
      } : row);
      setThreads(apply);
      setRecoveryThreads(apply);
    } catch {
      setDeleteError("Could not update automatic cleanup. Reopen cloud workspaces and try again.");
    } finally {
      setSavingCleanup(null);
    }
  }

  useEffect(() => {
    if (!deleteTarget && !diskRecovery) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || deleteBusy) return;
      if (deleteTarget) setDeleteTarget(null);
      else { setDiskRecovery(false); setDeleteError(null); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [deleteTarget, diskRecovery, deleteBusy]);

  useEffect(() => {
    if (!deleteTarget && !diskRecovery) return;
    const previous = document.activeElement as HTMLElement | null;
    const dialog = document.querySelector<HTMLElement>("[data-code-action-dialog]");
    const focusable = () => Array.from(dialog?.querySelectorAll<HTMLElement>("button:not(:disabled), [href], input:not(:disabled), [tabindex='0']") ?? []);
    focusable()[0]?.focus();
    const trap = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const items = focusable();
      if (!items.length) { event.preventDefault(); return; }
      if (event.shiftKey && document.activeElement === items[0]) { event.preventDefault(); items.at(-1)?.focus(); }
      else if (!event.shiftKey && document.activeElement === items.at(-1)) { event.preventDefault(); items[0]?.focus(); }
    };
    document.addEventListener("keydown", trap);
    return () => { document.removeEventListener("keydown", trap); previous?.focus(); };
  }, [deleteTarget, diskRecovery]);

  function rememberRepo(saved: RepoRow) {
    setRepos(rows => [saved, ...rows.filter(repo => repo.id !== saved.id)]);
  }

  async function handleCreateThread(project?: RepoRow) {
    setCreating(true);
    setError(null);
    try {
      const existing = project ?? findSavedRepo(repos, newRepoSlug);
      const matches = (row: ThreadRow) => row.repo_id === project?.id && row.runner_mode === "agent37";
      const previous = project && (threads.find(matches) ?? (hasMoreThreads ? (await allThreadsForActions(project.id)).find(matches) : undefined));
      let repoId: string | null = existing?.id ?? null;
      if (!repoId && cleanRepoName(newRepoSlug).includes("/")) {
        const saved = await codeApi.upsertRepo({
          github_repo_id: newLocalRepoId(),
          full_name: cleanRepoName(newRepoSlug),
          default_branch: newBranch.trim() || "main",
        });
        rememberRepo(saved);
        repoId = saved.id;
      }
      const created = await codeApi.createThread({
        title: project ? undefined : newTitle.trim() || undefined,
        repo_id: repoId,
        base_branch: project ? previous?.base_branch || project.default_branch || "main" : newBranch.trim() || "main",
        runner_mode: "agent37",
        compute_weight: project ? Math.min(previous?.compute_weight ?? 1, maxWeight) : newWeight,
        compute_auto_delete: !project && temporaryWorkspace,
        provider: previous?.provider ?? newProvider,
        model: previous?.model ?? newModel.trim(),
        reasoning_effort: previous?.reasoning_effort ?? newEffort,
      });
      if (!project && newPrompt.trim()) queuedPromptRef.current = { threadId: created.id, text: newPrompt.trim() };
      setMobilePane("chat");
      requestAnimationFrame(() => composerRef.current?.focus());
      setThreads((prev) => [created, ...prev]);
      setActiveId(created.id);
      setShowNewModal(false);
      if (!project) {
        setNewPrompt("");
        setNewTitle("");
        setTemporaryWorkspace(false);
      }
      setView("threads");
    } catch (err) {
      if (err instanceof Error && err.message.includes("compute_disk_limit")) {
        setError(null);
        void openDiskRecovery();
      } else setError(friendlyError(err instanceof Error ? err.message : "Failed to start thread"));
    } finally {
      setCreating(false);
    }
  }
 return { confirmDelete, changeCleanup, rememberRepo, handleCreateThread };
}
