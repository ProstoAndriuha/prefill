import { CodeNewThreadDialog } from "./CodeNewThreadDialog";
import { CodeDeleteDialog } from "./CodeDeleteDialog";
import { CodeMobileNavigation } from "./CodeMobileNavigation";
import { CodeWorkspace } from "./CodeWorkspace";
import { CodeSettings } from "./CodeSettings";
import { CodeSidebar } from "./CodeSidebar";

import { AppMenuButton, AppRail } from "../../../../prefill-notes/apps/notes-web/src/AppRail";
import { SuiteWordmark } from "../../SuiteWordmark";

import { OnboardingFlow } from "./OnboardingFlow";
import { Workspace } from "./Workspace";

import { checksPrompt } from "./readiness";
import { PrPanel } from "./PrPanel";
import { ReviewPanel } from "./ReviewPanel";

import { ThreadTimingPanel } from "./threadTiming";
import "./code.css";
import type { useCodeController } from "./useCodeController";
import { newestThreadFirst } from "./code-app-tools";
export function CodeView({ c }: { c: ReturnType<typeof useCodeController> }) {
 const {
    inputMode,
    setInputMode,
    unauth,
    view,
    setView,
    workspaceRef,
    mobilePane,
    setMobilePane,
    expanded,
    setExpanded,
    target,
    width,
    setWidth,
    inspectorOpen,
    sidebarCollapsed,
    setSidebarCollapsed,
    threads,
    setThreads,
    deleteTarget,
    deleteError,
    setDeleteError,
    diskRecovery,
    setDiskRecovery,
    savingCleanup,
    recoveryThreads,
    recoveryLoading,
    repos,
    providers,
    activeId,
    setActiveId,
    setPrompt,
    diff,
    setDiffRevision,
    diffLoading,
    diffError,
    setError,
    sendPhase,
    setShowNewModal,
    diskUsage,
    retentionHours,
    composerRef,
    inspectorRef,
    timingRows,
    coldOnly,
    setColdOnly,
    timing,
    startHistory,
    queuedPromptRef,
    activeIdRef,
    activeThread,
    closeInspector,
    refreshAll,
    ensureRunnerReady,
    sendPromptText,
    requestDeleteThread,
    changeCleanup,
    rememberRepo,
    handleRefreshDiff,
    timeline,
    archived,
    findings,
    snapshot,
    startup,
    checks,
    running,
    discovery,
    onProgress,
    submitReview,
    sendPreviewPrompt,
    isWide,
    me,
    onOpenSecurity,
  } = c;
 if (unauth) {
    return (
      <>
        <AppRail current="code" onAccount={() => onOpenSecurity()} accountInitial={me.user.email[0]} accountLabel={me.user.email} />
        <div className="code-auth-gate">
          <div className="code-auth-card">
            <SuiteWordmark product="code" />
            <h1>Session expired</h1>
            <p>Reload to sign back into Prefill Code.</p>
            <div className="code-row">
              <button type="button" className="code-btn primary" onClick={() => location.reload()}>
                Reload
              </button>
            </div>
          </div>
        </div>
      </>
    );
  }
return (
    <>
      <AppRail
        current="code"
        onSettings={() => setView((v) => (v === "settings" ? (threads.length ? "threads" : "onboarding") : "settings"))}
        onAccount={() => onOpenSecurity()}
        accountInitial={me.user.email[0]}
        accountLabel={me.user.email}
      />
      <div
        style={{ "--review-width": width + "px" } as React.CSSProperties}
        className={`code-shell${expanded && inspectorOpen ? " is-expanded-review" : ""}${isWide ? " is-wide" : ""}${inspectorOpen ? " is-inspector-open" : ""}${sidebarCollapsed ? " is-sidebar-collapsed" : ""}`}
        data-input-mode={inputMode}
        onPointerDownCapture={() => setInputMode("pointer")}
        data-pane={view === "onboarding" ? "onboarding" : view === "settings" ? "settings" : mobilePane}
      >
        <CodeSidebar c={c} />

        {view === "onboarding" ? (
          <div className="code-main">
              <header className="code-topbar code-guide-header">
                <div className="code-brand-group"><AppMenuButton /><SuiteWordmark product="Code" /></div>
                {sidebarCollapsed && (
                <button type="button" className="code-mini-btn" title="Expand sidebar (⌘B)" onClick={() => setSidebarCollapsed(false)}>
                  ◧ Threads
                </button>
                )}
              </header>
            <OnboardingFlow
              providers={providers}
              repos={repos}
              onProviderSaved={refreshAll}
              onRepoSaved={rememberRepo}
              onThreadStarted={(thread, initialPrompt) => {
                if (initialPrompt) queuedPromptRef.current = { threadId: thread.id, text: initialPrompt };
                setThreads((prev) => [thread, ...prev]);
                setActiveId(thread.id);
                setView("threads");
              }}
            />
          </div>
        ) : view === "settings" ? (
          <CodeSettings c={c} />
        ) : (
          <>
            <CodeWorkspace c={c} />

            {inspectorOpen && <button type="button" className="code-inspector-backdrop" tabIndex={-1} aria-label="Close workspace" onClick={closeInspector} />}
            <section className="code-diff-pane" ref={inspectorRef} aria-label="Workspace"
              role={inspectorOpen && window.matchMedia("(min-width: 820px) and (max-width: 1179px)").matches ? "dialog" : "region"}
              aria-modal={inspectorOpen && window.matchMedia("(min-width: 820px) and (max-width: 1179px)").matches ? true : undefined}>
              {!expanded && <div className="code-resize" role="separator" aria-label="Resize inspector" aria-orientation="vertical"
                tabIndex={0} aria-valuemin={390} aria-valuemax={1000} aria-valuenow={width}
                onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)}
                onPointerMove={e => {
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) setWidth(Math.max(390, Math.min(1000, window.innerWidth - e.clientX)));
                }}
                onKeyDown={e => {
                  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                  e.preventDefault();
                  setWidth(w => Math.max(390, Math.min(1000, w + (e.key === "ArrowLeft" ? 30 : -30))));
                }} />}
              {!archived && activeThread ? <Workspace key={activeThread.id} ref={workspaceRef}
                threadId={activeThread.id} visible={inspectorOpen || mobilePane === "inspector"}
                expanded={expanded} onExpand={() => setExpanded(v => !v)} onClose={closeInspector}
                discovery={discovery} running={running} revision={diff ? snapshot : null} startup={startup}
                onWake={() => ensureRunnerReady(activeThread, false)}
                onSaved={() => setDiffRevision(v => v + 1)}
                onAsk={text => {
                  setPrompt(old => old ? old + "\n\n" + text : text);
                  if (window.matchMedia("(max-width: 1179px)").matches) closeInspector();
                  requestAnimationFrame(() => composerRef.current?.focus());
                }}
                onSend={sendPreviewPrompt} count={findings.count} findings={findings.panel}
                pr={activeThread.repo_id && <PrPanel latestResponse={[...timeline].reverse().find(item => item.kind === "assistant")?.body} key={activeThread.id} thread={activeThread} diff={diff} onSendReview={sendPromptText} onCreated={refreshAll} />}
                review={<ReviewPanel reviewerInitial={me.user.email[0]} key={activeId} threadId={activeId ?? undefined} expanded={expanded} target={target} renderFinding={findings.render} findingKeys={findings.keys}
                  diff={diff} summary={findings.summary} findingCounts={findings.byFile} onProgress={onProgress}
                  loading={diffLoading}
                  error={diffError}
                  onRefresh={() => void handleRefreshDiff()}
                  onSendReview={submitReview}
                />}
                checks={<div className="ws-checks">{["Build", "Tests", "Lint", "Types"].map(name => {
                      const result = checks.get(name);
                      return <div key={name}><strong>{name}</strong> {result ? result.status + " · " + result.evidence : "Unknown"}</div>;
                    })}
                    <button type="button" className="code-btn" disabled={!snapshot || !!sendPhase || diffLoading}
                      onClick={() => void sendPromptText(checksPrompt(snapshot))}>Run pre-merge checks</button>
                  </div>}
              /> : <button className="code-btn" onClick={closeInspector}>Close workspace</button>}
            </section>
          </>
        )}

        <CodeMobileNavigation c={c} />

        {diskRecovery && !deleteTarget && (
          <div className="code-modal-backdrop">
            <div className="code-modal" role="dialog" aria-modal="true" data-code-action-dialog aria-labelledby="code-disk-recovery-title">
              <h2 id="code-disk-recovery-title">Cloud workspaces{diskUsage && ` · ${diskUsage.used} of ${diskUsage.limit} slots used`}</h2>
              <p className="code-modal-description">Sleeping workspaces use a slot. Automatic cleanup removes workspace files and frees the slot, keeping thread history. Save changes to your repository first.</p>
              {recoveryLoading ? <p role="status">Loading cloud threads…</p> : recoveryThreads.length ? (
                <div className="code-recovery-list">{recoveryThreads.map((thread) => (
                  <div key={thread.id} className="code-recovery-row">
                    <div className="code-disk-details">
                    <button type="button" className="code-workspace-link" onClick={() => {
                      setDiskRecovery(false);
                      if (thread.id !== activeIdRef.current) { timing.select(thread.id); startHistory(thread.id); }
                      setActiveId(thread.id);
                      setThreads(list => list.some(t => t.id === thread.id) ? list : [...list, thread].sort(newestThreadFirst));
                      setView("threads");
                      setMobilePane("chat");
                      setError(null);
                    }}>{thread.title}<small>{thread.branch_name} · {thread.sandbox_state}</small></button>
                    <label className="code-cleanup-option">
                      <input type="checkbox" checked={thread.compute_auto_delete} disabled={!!savingCleanup || !diskUsage}
                        onChange={() => void changeCleanup(thread)} aria-label={`Automatic cleanup for ${thread.title}`} />
                      {savingCleanup === thread.id ? "Saving…" : thread.compute_auto_delete && thread.compute_expires_at
                        ? `Cleanup scheduled for ${new Date(thread.compute_expires_at).toLocaleString()}`
                        : diskUsage ? `Auto-clean after ${retentionHours / 24} days asleep` : "Automatic cleanup"}
                    </label>
                    </div>
                    <button type="button" className="code-btn" disabled={!!savingCleanup} onClick={() => requestDeleteThread(thread)}>Delete</button>
                  </div>
                ))}</div>
              ) : <p>No retained cloud threads found.</p>}
              {deleteError && <p role="alert">{deleteError}</p>}
              <div className="code-row" style={{ justifyContent: "flex-end" }}>
                <button type="button" className="code-btn" onClick={() => { setDiskRecovery(false); setDeleteError(null); }}>Close</button>
                <button type="button" className="code-btn primary" onClick={() => { setDiskRecovery(false); setDeleteError(null); setShowNewModal(true); }}>Return to new thread</button>
              </div>
            </div>
          </div>
        )}
        <CodeDeleteDialog c={c} />
        <CodeNewThreadDialog c={c} />
      </div>
      {timing.enabled && <ThreadTimingPanel rows={timingRows} coldOnly={coldOnly} onColdOnly={setColdOnly} />}
    </>
  );
}
