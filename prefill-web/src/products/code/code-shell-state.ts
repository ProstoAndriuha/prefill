import { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from "react";
import { codeApi, type GitDiffResult, type ProviderRow, type RepoRow, type StreamEvent, type ThreadRow, type UsageSummary } from "./api";
import { type WorkspaceHandle } from "./Workspace";
import { type ModelSelection } from "./ModelPicker";
import { LatestHistoryRequests, ThreadReplayCache } from "./threadReplay";
import { ThreadTiming, type TimingRow } from "./threadTiming";
import "./code.css";
import type { ShellProps } from "../../../../prefill-notes/apps/notes-web/src/App";

import { ThemePref, readStoredTheme, PendingApproval, EMPTY_PROMPTS, SessionPrompt } from "./code-app-tools";
type Input = Pick<ShellProps, "me" | "onOpenSecurity">;
export function useCodeShellState(input: Input) {
 const {
    me,
  } = input;
const [inputMode, setInputMode] = useState<"pointer" | "keyboard">("keyboard");
  useEffect(() => {
    // Tab can enter the shell from a control outside it.
    const handleTab = (event: KeyboardEvent) => {
      if (event.key === "Tab") setInputMode("keyboard");
    };
    document.addEventListener("keydown", handleTab, true);
    return () => document.removeEventListener("keydown", handleTab, true);
  }, []);
  const [theme, setTheme] = useState<ThemePref>(() => readStoredTheme());
  const [unauth, setUnauth] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [view, setView] = useState<"threads" | "onboarding" | "settings">("threads");
  const workspaceRef = useRef<WorkspaceHandle>(null);
  const setRightTab = useCallback((kind: Parameters<WorkspaceHandle["open"]>[0]) => workspaceRef.current?.open(kind), []);
  const [mobilePane, setMobilePane] = useState<"threads" | "chat" | "inspector">("chat");
  const [expanded, setExpanded] = useState(false);
  const [target, setTarget] = useState<{ path: string; line?: number; nonce: number }>();
  const [width, setWidth] = useState(() => {
    try { return Math.max(390, Math.min(1000, Number(localStorage.getItem("code-review-width")) || 640)); }
    catch { return 640; }
  });
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem("prefill-code-sidebar") === "collapsed";
    } catch {
      return false;
    }
  });

  const [selections, setSelections] = useState<Record<string, ModelSelection>>({});
  const [threads, setThreads] = useState<ThreadRow[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<{ label: string; ids: string[]; project?: boolean; repoIds?: string[] } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [diskRecovery, setDiskRecovery] = useState(false);
  const [savingCleanup, setSavingCleanup] = useState<string | null>(null);
  const [recoveryThreads, setRecoveryThreads] = useState<ThreadRow[]>([]);
  const [recoveryLoading, setRecoveryLoading] = useState(false);
  const [hasMoreThreads, setHasMoreThreads] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const historyLoadedRef = useRef(false);
  const historyLoadingRef = useRef(false);
  const [repos, setRepos] = useState<RepoRow[]>([]);
  const [providers, setProviders] = useState<ProviderRow[]>([]);
  const [usage, setUsage] = useState<UsageSummary | null>(null);

  const [activeId, setActiveId] = useState<string | null>(null);
  const [events, setEvents] = useState<StreamEvent[]>([]);
  const [pendingByThread, setPendingByThread] = useState<Record<string, SessionPrompt[]>>({});
  const sentPrompts = activeId ? pendingByThread[activeId] ?? EMPTY_PROMPTS : EMPTY_PROMPTS;
  const removePending = useCallback((id: string, ids: Set<string>) => {
    setPendingByThread(previous => {
      const pending = previous[id];
      if (!pending?.some(item => ids.has(item.requestId))) return previous;
      return { ...previous, [id]: pending.filter(item => !ids.has(item.requestId)) };
    });
  }, []);
  const [liveText, setLiveText] = useState("");
  const [approval, setApproval] = useState<PendingApproval | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const prompt = activeId ? drafts[activeId] ?? "" : "";
  const setPrompt = useCallback((value: SetStateAction<string>) => {
    if (!activeId) return;
    setDrafts((previous) => {
      const current = previous[activeId] ?? "";
      const next = typeof value === "function" ? value(current) : value;
      return current === next ? previous : { ...previous, [activeId]: next };
    });
  }, [activeId]);
  const [diff, setDiff] = useState<GitDiffResult | null>(null);
  const [diffRevision, setDiffRevision] = useState(0);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wsState, setWsState] = useState<"connecting" | "open" | "reconnecting">("connecting");
  const [historyLoadingThread, setHistoryLoadingThread] = useState(false);
  const [olderLoading, setOlderLoading] = useState(false);
  const [hasOlderEvents, setHasOlderEvents] = useState(false);
  const [eventHistoryError, setEventHistoryError] = useState<string | null>(null);
  const [historyRetry, setHistoryRetry] = useState(0);
  const [delivery, setDelivery] = useState<{ id: string; phase: "waking" | "connecting" | "sending" | "rewinding" } | null>(null);
  const sendPhase = delivery?.id === activeId ? delivery?.phase : null;
  const [rewindPending, setRewindPending] = useState<string | null>(null);

  const [showNewModal, setShowNewModal] = useState(false);
  const [newWeight, setNewWeight] = useState(1);
  const [maxWeight, setMaxWeight] = useState(1);
  const [diskUsage, setDiskUsage] = useState<{ used: number; limit: number } | null>(null);
  const [retentionHours, setRetentionHours] = useState(24);
  const [temporaryWorkspace, setTemporaryWorkspace] = useState(false);
  useEffect(() => {
    if (!showNewModal && !diskRecovery) return;
    let cancelled = false;
    setDiskUsage(null);
    void codeApi.compute().then((usage) => {
      if (!cancelled) {
        setDiskUsage({ used: usage.retained_disks, limit: usage.limits.retained_disks });
        setMaxWeight(usage.limits.max_weight);
        setRetentionHours(usage.limits.retention_hours);
        setNewWeight((weight) => Math.min(weight, usage.limits.max_weight));
      }
    }).catch(() => { if (!cancelled) { setMaxWeight(1); setNewWeight(1); } });
    return () => { cancelled = true; };
  }, [showNewModal, diskRecovery, recoveryThreads.length]);
  const [newRepoSlug, setNewRepoSlug] = useState("");
  const [newBranch, setNewBranch] = useState("main");
  const [newProvider, setNewProvider] = useState("opencode-go");
  const [newModel, setNewModel] = useState("deepseek-v4.1-flash");
  const [newEffort, setNewEffort] = useState("off");
  const [newPrompt, setNewPrompt] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [creating, setCreating] = useState(false);

  const [newKeyProvider, setNewKeyProvider] = useState("openrouter");
  const [newKeyValue, setNewKeyValue] = useState("");
  const [newKeyBaseUrl, setNewKeyBaseUrl] = useState("");
  const [repoInput, setRepoInput] = useState("");
  const [repoSetupInput, setRepoSetupInput] = useState("");

  const commandEventRef = useRef<((event: StreamEvent) => void) | null>(null);
  const clearApprovalRef = useRef<((id: string) => void) | null>(null);
  const loadOlderRef = useRef<(() => void) | null>(null);
  const scrollAnchorRef = useRef<{ height: number; top: number } | null>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const streamRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const modalRef = useRef<HTMLDivElement>(null);
  const inspectorRef = useRef<HTMLElement>(null);
  const inspectorOpenerRef = useRef<HTMLElement | null>(null);
  const diffRequestRef = useRef(0);
  const manualDiffRef = useRef<number | null>(null);
  const readinessRef = useRef(new Map<string, Promise<void>>());
  const lastSeqRef = useRef<number>(0);
  const replayCache = useMemo(() => new ThreadReplayCache(), [me.user.id]);
  const historyRequests = useMemo(() => new LatestHistoryRequests<import("./api").ThreadEventPage>(), [me.user.id]);
  const selectedRequestRef = useRef<{ id: string; promise: Promise<import("./api").ThreadEventPage> } | null>(null);
  const [timingRows, setTimingRows] = useState<TimingRow[]>([]);
  const [coldOnly, setColdOnly] = useState(true);
  const timing = useMemo(() => new ThreadTiming(row => setTimingRows(rows => [row, ...rows].slice(0, 10))), []);
  const coldTiming = timing.enabled && coldOnly;
  const startHistory = useCallback((id: string) => {
    selectedRequestRef.current = null;
    if (!coldTiming && replayCache.get(me.user.id + ":" + id)) return;
    const promise = historyRequests.get(id, () =>
      timing.request(id, "selection", mark => codeApi.threadEvents(id, undefined, undefined, mark, "high"))
    );
    selectedRequestRef.current = { id, promise };
    void promise.catch(() => {});
  }, [coldTiming, replayCache, me.user.id, historyRequests, timing]);
  const approvalRef = useRef(approval);
  approvalRef.current = approval;
  const queuedPromptRef = useRef<{ threadId: string; text: string } | null>(null);
  const sendingRef = useRef(false);
  const activeIdRef = useRef(activeId);
  const eventCountRef = useRef(0);
  const activeThread = threads.find((t) => t.id === activeId) ?? null;
  const activeThreadRef = useRef(activeThread);
  activeThreadRef.current = activeThread;
  activeIdRef.current = activeId;
  eventCountRef.current = events.length;

  const openInspector = useCallback(() => {
    inspectorOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setInspectorOpen(true);
    if (window.matchMedia("(max-width: 819px)").matches) setMobilePane("inspector");
  }, []);
 return {
    inputMode, setInputMode, theme, setTheme, unauth, setUnauth, loaded, setLoaded, view,
    setView, workspaceRef, setRightTab, mobilePane, setMobilePane, expanded, setExpanded,
    target, setTarget, width, setWidth, inspectorOpen, setInspectorOpen, sidebarCollapsed,
    setSidebarCollapsed, selections, setSelections, threads, setThreads, deleteTarget,
    setDeleteTarget, deleteBusy, setDeleteBusy, deleteError, setDeleteError, diskRecovery,
    setDiskRecovery, savingCleanup, setSavingCleanup, recoveryThreads, setRecoveryThreads,
    recoveryLoading, setRecoveryLoading, hasMoreThreads, setHasMoreThreads, historyLoading,
    setHistoryLoading, historyError, setHistoryError, historyLoadedRef, historyLoadingRef,
    repos, setRepos, providers, setProviders, usage, setUsage, activeId, setActiveId, events,
    setEvents, pendingByThread, setPendingByThread, sentPrompts, removePending, liveText,
    setLiveText, approval, setApproval, drafts, setDrafts, prompt, setPrompt, diff, setDiff,
    diffRevision, setDiffRevision, diffLoading, setDiffLoading, diffError, setDiffError, error,
    setError, wsState, setWsState, historyLoadingThread, setHistoryLoadingThread, olderLoading,
    setOlderLoading, hasOlderEvents, setHasOlderEvents, eventHistoryError, setEventHistoryError,
    historyRetry, setHistoryRetry, delivery, setDelivery, sendPhase, rewindPending,
    setRewindPending, showNewModal, setShowNewModal, newWeight, setNewWeight, maxWeight,
    setMaxWeight, diskUsage, setDiskUsage, retentionHours, setRetentionHours,
    temporaryWorkspace, setTemporaryWorkspace, newRepoSlug, setNewRepoSlug, newBranch,
    setNewBranch, newProvider, setNewProvider, newModel, setNewModel, newEffort, setNewEffort,
    newPrompt, setNewPrompt, newTitle, setNewTitle, creating, setCreating, newKeyProvider,
    setNewKeyProvider, newKeyValue, setNewKeyValue, newKeyBaseUrl, setNewKeyBaseUrl, repoInput,
    setRepoInput, repoSetupInput, setRepoSetupInput, commandEventRef, clearApprovalRef,
    loadOlderRef, scrollAnchorRef, composerRef, streamRef, stickToBottom, modalRef,
    inspectorRef, inspectorOpenerRef, diffRequestRef, manualDiffRef, readinessRef, lastSeqRef,
    replayCache, historyRequests, selectedRequestRef, timingRows, setTimingRows, coldOnly,
    setColdOnly, timing, coldTiming, startHistory, approvalRef, queuedPromptRef, sendingRef,
    activeIdRef, eventCountRef, activeThread, activeThreadRef, openInspector,
  };
}
