import { beginThemeChange } from "../../shared/motion";
import { MotionSetting } from "../../shared/MotionSetting";
import { workedFor } from "./toolActivity";
import { restoreDraft } from "./promptDelivery";
import { RepoPicker } from "./RepoPicker";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type SetStateAction } from "react";
import { AppMenuButton, AppRail } from "../../../../prefill-notes/apps/notes-web/src/AppRail";
import type { ShellProps } from "../../../../prefill-notes/apps/notes-web/src/App";
import { SuiteWordmark } from "../../SuiteWordmark";
import {
  codeApi,
  type GitDiffResult,
  type ProviderRow,
  type RepoRow,
  type StreamEvent,
  type ThreadRow,
  type UsageSummary,
} from "./api";
import { ResponseCard, ToolActivity, Thinking, StatusCard } from "./ResponseView";
import { defaultModelForProvider, OnboardingFlow } from "./OnboardingFlow";
import { PortalPanel } from "./PortalPanel";
import { useFindings } from "./ReviewFindings";
import { PrPanel } from "./PrPanel";
import { ReviewPanel } from "./ReviewPanel";
import { CodeIcon } from "./CodeIcon";
import { MODEL_PROVIDERS, ModelPicker, type ModelSelection } from "./ModelPicker";
import { ThreadHistory } from "./ThreadHistory";
import { repoKey } from "./repoNames";
import { validRepoName, cleanRepoName, findSavedRepo, newLocalRepoId, uniqueRepos } from "./repoNames";
import { TurnChanges, WorkspaceChanges } from "./TurnChanges";
import { recordedChanges, type TurnChange } from "./diffStats";
import { historySnapshot, isStreamEvent, LatestHistoryRequests, mergeThreadEvents, ThreadReplayCache } from "./threadReplay";
import { ThreadTiming, ThreadTimingPanel, type TimingRow } from "./threadTiming";
import "./code.css";

function friendlyError(raw: string): string {
  if (raw.includes("compute_quota_exhausted")) return "Your monthly cloud compute allowance is exhausted. Review your plan.";
  if (raw.includes("compute_disk_limit")) return "All cloud workspace slots are in use. Resume an existing workspace or free a slot.";
  if (raw.includes("compute_concurrency_limit")) return "Your cloud concurrency limit is reached. Wait for another machine to sleep.";
  if (raw.includes("compute_size_unavailable")) return "This machine size is unavailable on your current plan.";
  if (raw.includes("compute_already_running")) return "This cloud machine is already starting or running. Try reconnecting shortly.";
  if (raw.includes("thread_settings_unavailable")) return "Wait for this response to finish before changing models.";
  if (raw.includes("runner_offline")) {
    return "The cloud workspace is offline. Try sending again.";
  }
  if (raw.includes("sandbox_create_failed") || raw.includes("sandbox_start_failed") || raw.includes("sandbox_exec_failed")) {
    return "Could not start the cloud sandbox. Your draft is preserved. Try sending again.";
  }
  if (raw.includes("provider_key_not_configured")) {
    return "No API key saved for this provider. Add one in Settings & keys.";
  }
  if (raw.includes("502")) {
    return "The cloud sandbox service is temporarily unavailable. Try sending again.";
  }
  return raw;
}

const THEME_KEY = "prefill-theme";
const THEME_OPTIONS = ["auto", "paper", "sepia", "latte", "dark", "nord", "terminal"] as const;
type ThemePref = (typeof THEME_OPTIONS)[number];

function applyTheme(pref: ThemePref) {
  const resolved =
    pref === "auto"
      ? window.matchMedia?.("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "paper"
      : pref;
  if (resolved === "paper") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", resolved);
}

function readStoredTheme(): ThemePref {
  try {
    const raw = localStorage.getItem(THEME_KEY) as ThemePref | null;
    return raw && THEME_OPTIONS.includes(raw) ? raw : "auto";
  } catch {
    return "auto";
  }
}

interface PendingApproval {
  id: string;
  name: string;
  risk: string;
  preview: string;
}

interface TimelineItem {
  id: string;
  kind: "assistant" | "tool" | "status" | "user";
  title?: string;
  body: string;
  status?: "running" | "ok" | "error";
  changes?: TurnChange[];
  patches?: string[];
  stats?: string;
  elapsed?: string;
  progress?: string;
}

const EMPTY_PROMPTS: SessionPrompt[] = [];

interface SessionPrompt {
  text: string;
  afterEvent: number;
  requestId: string;
}

const completedTurnChanges = new WeakMap<StreamEvent, { changes: TurnChange[]; patches?: string[] }>();

function newestThreadFirst(a: ThreadRow, b: ThreadRow): number {
  const normalize = (date: string) => date.replace(/(?:\.(\d+))?Z$/, (_, fraction: string | undefined) => `.${(fraction ?? "").padEnd(9, "0")}Z`);
  return Date.parse(b.updated_at) - Date.parse(a.updated_at)
    || normalize(b.updated_at).localeCompare(normalize(a.updated_at))
    || b.id.localeCompare(a.id);
}

function buildTimeline(events: StreamEvent[], prompts: SessionPrompt[]): TimelineItem[] {
  const items: TimelineItem[] = [];
  const toolIndex = new Map<string, number>();
  const completedEvents = new Map<string, StreamEvent>();
  const persistedIds = new Set(events.filter((event) => event.kind === "user_prompt").map((event) => String(event.payload.request_id ?? "")));
  const pendingPrompts = prompts.filter((prompt) => !persistedIds.has(prompt.requestId));
  const promptsAt = new Map<number, SessionPrompt[]>();
  for (const prompt of pendingPrompts) {
    const at = promptsAt.get(prompt.afterEvent) ?? [];
    at.push(prompt);
    promptsAt.set(prompt.afterEvent, at);
  }

  for (let i = 0; i < events.length; i++) {
    promptsAt.get(i)?.forEach((prompt) => {
      items.push({ id: `user-${prompt.requestId}`, kind: "user", body: prompt.text });
    });
    const ev = events[i];
    const p = ev.payload;
    if (ev.kind === "user_prompt") {
      items.push({ id: `user-${String(p.request_id ?? ev.seq)}`, kind: "user", body: String(p.text ?? "") });
    } else if (ev.kind === "tool_start") {
      const id = String(p.id ?? i);
      toolIndex.set(id, items.length);
      items.push({ id: `tool-${id}`, kind: "tool", title: String(p.name ?? "tool"), progress: typeof p.progress === "string" ? p.progress : undefined, body: "", status: "running" });
    } else if (ev.kind === "tool_output_delta") {
      const idx = toolIndex.get(String(p.id ?? ""));
      if (idx !== undefined) items[idx].body += String(p.chunk ?? "");
    } else if (ev.kind === "tool_finished") {
      const id = String(p.tool_use_id ?? "");
      const idx = toolIndex.get(id);
      const isErr = Boolean(p.is_error);
      const content = String(p.content ?? "");
      if (idx !== undefined) {
        items[idx].status = isErr ? "error" : "ok";
        if (content) items[idx].body = content;
      } else {
        items.push({ id: `tool-fin-${i}`, kind: "tool", title: "Tool output", body: content, status: isErr ? "error" : "ok" });
      }
    } else if (ev.kind === "done") {
      const summary = p.summary as { final_text?: string; metrics?: {
        total_usage?: { input: number; output: number; cache_read?: number; cache_write?: number };
        duration_ms?: number;
      } } | undefined;
      const usage = summary?.metrics?.total_usage;
      const duration = summary?.metrics?.duration_ms;
      const stats = usage && Number.isFinite(usage.input) && Number.isFinite(usage.output)
        ? [
            usage.input.toLocaleString() + " tokens in", usage.output.toLocaleString() + " out",
            usage.cache_read && usage.cache_read.toLocaleString() + " cache read",
            usage.cache_write && usage.cache_write.toLocaleString() + " cache write",
          ].filter(Boolean).join(" · ")
        : undefined;
      if (summary?.final_text) {
        const id = `done-${i}`;
        completedEvents.set(id, ev);
        items.push({ id, kind: "assistant", body: summary.final_text, stats, elapsed: workedFor(duration) });
      }
    } else if (ev.kind === "error") {
      items.push({ id: `err-${i}`, kind: "status", title: "Error", body: String(p.message ?? "Unknown error") });
    } else if (ev.kind === "rewound") {
      items.push({
        id: `rw-${i}`,
        kind: "status",
        title: "Rewound",
        body: `Restored ${String(p.files_restored ?? 0)} file(s), removed ${String(p.files_removed ?? 0)} file(s).`,
      });
    }
  }
  pendingPrompts.forEach((prompt) => {
    if (prompt.afterEvent >= events.length) items.push({ id: `user-${prompt.requestId}`, kind: "user", body: prompt.text });
  });
  let tools: TimelineItem[] = [];
  for (const item of items) {
    if (item.kind === "tool") tools.push(item);
    else {
      if (item.kind === "assistant") {
        const event = completedEvents.get(item.id);
        let result = event && completedTurnChanges.get(event);
        if (!result) {
          const changes = recordedChanges(tools);
          result = { changes, patches: changes.length ? tools.filter(tool => recordedChanges([tool]).length).map(tool => tool.body) : undefined };
          if (event) completedTurnChanges.set(event, result);
        }
        item.changes = result.changes;
        item.patches = result.patches;
      }
      tools = [];
    }
  }
  return items;
}

export function CodeApp({ me, onOpenSecurity }: ShellProps) {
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
  const [rightTab, setRightTab] = useState<"review" | "findings" | "portal">("review");
  const [mobilePane, setMobilePane] = useState<"threads" | "chat" | "inspector">("chat");
  const [expanded, setExpanded] = useState(false);
  const [target, setTarget] = useState<{ path: string; line?: number; nonce: number }>();
  const [width, setWidth] = useState(() => {
    try { return Math.max(390, Math.min(1000, Number(localStorage.getItem("code-review-width")) || 510)); }
    catch { return 510; }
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

  useEffect(() => {
    function reviewFile(event: Event) {
      const { path, line } = (event as CustomEvent).detail;
      setTarget({ path, line, nonce: performance.now() });
      setRightTab("review");
      openInspector();
    }
    function shortcut(event: KeyboardEvent) {
      if (view === "threads" && activeId && (event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === "e" && !document.querySelector("dialog[open]")) {
        event.preventDefault();
        setRightTab("review");
        openInspector();
      }
    }
    window.addEventListener("code:review-file", reviewFile);
    window.addEventListener("keydown", shortcut);
    return () => {
      window.removeEventListener("code:review-file", reviewFile);
      window.removeEventListener("keydown", shortcut);
    };
  }, [activeId, view, openInspector]);

  useEffect(() => {
    try { localStorage.setItem("code-review-width", String(width)); } catch { /* storage disabled */ }
  }, [width]);

  const closeInspector = useCallback(() => {
    setExpanded(false);
    setInspectorOpen(false);
    setMobilePane((pane) => pane === "inspector" ? "chat" : pane);
    const opener = inspectorOpenerRef.current;
    window.requestAnimationFrame(() => {
      if (opener?.isConnected) opener.focus();
    });
  }, []);

  useEffect(() => {
    if (!inspectorOpen && mobilePane !== "inspector") return;
    const panel = inspectorRef.current;
    panel?.querySelector<HTMLButtonElement>(".code-inspector-close")?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || document.querySelector("dialog[open]")) return;
      if (event.key === "Escape") {
        event.preventDefault();
        closeInspector();
      }
      if (event.key !== "Tab" || !window.matchMedia("(min-width: 820px) and (max-width: 1179px)").matches || !panel) return;
      const focusable = Array.from(panel.querySelectorAll<HTMLElement>("button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), iframe, [tabindex='0']"))
        .filter((element) => element.getClientRects().length > 0);
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [inspectorOpen, mobilePane, closeInspector]);

  useEffect(() => {
    const input = composerRef.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 180)}px`;
  }, [prompt, view]);

  useEffect(() => {
    stickToBottom.current = true;
  }, [activeId]);

  useLayoutEffect(() => {
    timing.committed(activeId, events, events.length);
  }, [timing, activeId, events]);

  useLayoutEffect(() => {
    const anchor = scrollAnchorRef.current;
    const el = streamRef.current;
    if (!anchor || !el) return;
    scrollAnchorRef.current = null;
    el.scrollTop = anchor.top + el.scrollHeight - anchor.height;
  }, [events]);

  useEffect(() => {
    if (stickToBottom.current && streamRef.current) {
      streamRef.current.scrollTop = streamRef.current.scrollHeight;
    }
  }, [events, sentPrompts, liveText, approval, activeId, sendPhase, error]);

  useEffect(() => {
    if (!showNewModal) return;
    const previous = document.activeElement as HTMLElement | null;
    const modal = modalRef.current;
    const focusable = () => Array.from(modal?.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex='0']") ?? []);
    focusable()[0]?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setShowNewModal(false);
      if (e.key !== "Tab") return;
      const elements = focusable();
      const first = elements[0];
      const last = elements[elements.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    }
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); previous?.focus(); };
  }, [showNewModal]);

  useEffect(() => {
    applyTheme(theme);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const refreshAll = useCallback(async () => {
    try {
      const metadata = Promise.allSettled([codeApi.listRepos(), codeApi.listProviders()]).then(([reposResult, providersResult]) => {
        if (reposResult.status === "fulfilled") setRepos(reposResult.value);
        if (providersResult.status !== "fulfilled") return;
        const provList = providersResult.value;
        setProviders(provList);
        const savedDefault = provList.find((p) => p.provider !== "github" && p.is_default)
          ?? provList.find((p) => p.provider !== "github");
        if (savedDefault) {
          setNewProvider(savedDefault.provider);
          setNewModel(savedDefault.default_model || defaultModelForProvider(savedDefault.provider));
          setNewEffort("off");
        }
      });
      const list = await codeApi.listThreads();
      setUnauth(false);
      setThreads((previous) => {
        if (!historyLoadedRef.current) return list;
        const ids = new Set(list.map((thread) => thread.id));
        return [...list, ...previous.filter((thread) => !ids.has(thread.id))]
          .sort(newestThreadFirst);
      });
      if (!historyLoadedRef.current) setHasMoreThreads(list.length === 200);
      if (list.length === 0) {
        await metadata;
        setView((v) => (v === "settings" ? "settings" : "onboarding"));
      } else {
        if (!activeIdRef.current) startHistory(list[0].id);
        setActiveId((prev) => prev ?? list[0].id);
      }
      setLoaded(true);
      await metadata;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to load";
      if (msg.toLowerCase().includes("unauth") || msg.includes("401")) {
        setUnauth(true);
      } else {
        setError(msg);
      }
      setLoaded(true);
    }
  }, [startHistory]);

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

  useLayoutEffect(() => {
    if (!activeId) return;
    const cacheKey = me.user.id + ":" + activeId;
    const cached = coldTiming ? undefined : replayCache.get(cacheKey);
    timing.cacheUsed(activeId, !!cached);
    const abort = new AbortController();
    let allEvents = cached?.events.slice() ?? [];
    let maxStoredSeq = allEvents.reduce((max, event) => Math.max(max, event.seq), 0);
    const seen = new Set(allEvents.filter(event => event.seq > 0).map(event => event.seq));
    let currentLiveText = cached?.liveText ?? "";
    let currentApproval = cached?.approval ?? null;
    let size = cached?.size ?? 0;
    let hasMore = cached?.hasMore ?? false;
    let beforeSeq = cached?.nextBeforeSeq ?? null;
    let ready = !!cached;
    let cancelled = false;
    let olderBusy = false;
    let source: EventSource | undefined;
    let frame: number | undefined;
    let completionTimer: number | undefined;
    const earlyEvents: StreamEvent[] = [];
    setTarget(undefined);
    const initialEvents = allEvents.slice();
    if (cached) timing.expectCommit(activeId, initialEvents);
    setEvents(initialEvents);
    setLiveText(currentLiveText);
    setApproval(currentApproval);
    approvalRef.current = currentApproval;
    setHasOlderEvents(hasMore);
    setOlderLoading(false);
    setHistoryLoadingThread(!ready);
    setEventHistoryError(null);
    setWsState("connecting");
    setDiff(null);
    setDiffLoading(false);
    setDiffError(null);
    diffRequestRef.current++;
    manualDiffRef.current = null;
    setRewindPending(null);
    lastSeqRef.current = cached?.lastSeq ?? 0;

    function flush() {
      frame = undefined;
      if (cancelled) return;
      setEvents(allEvents.slice());
      setLiveText(currentLiveText);
      approvalRef.current = currentApproval;
      setApproval(currentApproval);
    }
    function schedule() {
      if (frame === undefined) frame = window.requestAnimationFrame(flush);
    }
    function applyEvent(event: StreamEvent, live: boolean) {
      if (event.seq > 0 && seen.has(event.seq)) return;
      if (event.seq > 0) seen.add(event.seq);
      const p = event.payload;
      size += JSON.stringify(event).length;
      if (activeId && event.kind === "user_prompt" && p.request_id) {
        const requestId = String(p.request_id);
        removePending(activeId, new Set([requestId]));
      }
      if (event.kind === "text_delta") {
        currentLiveText += String(p.text ?? "");
      } else if (event.kind !== "thinking_delta") {
        // Keep public text from intermediate steps with its tool, separate from the final answer.
        if (event.kind === "tool_start" && currentLiveText.trim()) {
          event = { ...event, payload: { ...p, progress: currentLiveText.trim() } };
          currentLiveText = "";
        }
        if (event.seq <= 0 || event.seq > maxStoredSeq) allEvents.push(event);
        else allEvents = mergeThreadEvents(allEvents, [event]);
        maxStoredSeq = Math.max(maxStoredSeq, event.seq);
      }
      if (event.kind === "done" || event.kind === "error" || (event.kind === "state_changed" && p.state === "idle")) {
        currentLiveText = "";
        currentApproval = null;
      }
      if (event.kind === "approval_required") {
        currentApproval = { id: String(p.id ?? ""), name: String(p.name ?? ""), risk: String(p.risk ?? "write"), preview: String(p.preview ?? "") };
      }
      if (event.kind === "state_changed" && p.state) {
        const state = String(p.state);
        setThreads(previous => previous.map(thread => thread.id === activeId ? { ...thread, agent_state: state } : thread));
      }
      if (live && event.kind === "done") {
        if (completionTimer !== undefined) window.clearTimeout(completionTimer);
        completionTimer = window.setTimeout(() => {
          setDiffRevision(revision => revision + 1);
          void refreshAll();
        }, 250);
      }
      if (live && event.kind === "rewound") setDiffRevision(revision => revision + 1);
      if (event.kind === "error") setRewindPending(null);
      approvalRef.current = currentApproval;
      if (event.kind === "user_prompt") flush();
      else schedule();
    }
    commandEventRef.current = event => {
      if (cancelled) return;
      if (!ready) earlyEvents.push(event);
      else applyEvent(event, true);
    };
    clearApprovalRef.current = id => {
      if (currentApproval?.id !== id) return;
      currentApproval = null;
      approvalRef.current = null;
      schedule();
    };
    loadOlderRef.current = () => {
      if (!ready || !hasMore || beforeSeq === null || olderBusy) return;
      olderBusy = true;
      setOlderLoading(true);
      setEventHistoryError(null);
      void codeApi.threadEvents(activeId, beforeSeq, abort.signal).then(page => {
        if (cancelled) return;
        const el = streamRef.current;
        if (el) scrollAnchorRef.current = { height: el.scrollHeight, top: el.scrollTop };
        stickToBottom.current = false;
        const older = page.events.filter(event => event.seq > 0 && !seen.has(event.seq));
        allEvents = [...older, ...allEvents];
        for (const event of page.events) if (event.seq > 0) { seen.add(event.seq); maxStoredSeq = Math.max(maxStoredSeq, event.seq); }
        size += JSON.stringify(page.events).length;
        hasMore = page.has_more && page.next_before_seq !== beforeSeq;
        beforeSeq = page.next_before_seq;
        setHasOlderEvents(hasMore);
        setEvents(allEvents.slice());
      }).catch(err => {
        if (!cancelled) setEventHistoryError(err instanceof Error ? err.message : "Could not load older messages.");
      }).finally(() => {
        olderBusy = false;
        if (!cancelled) setOlderLoading(false);
      });
    };
    function connect() {
      if (cancelled) return;
      source = new EventSource(codeApi.threadStreamUrl(activeId!, lastSeqRef.current), { withCredentials: true });
      source.onopen = () => { if (!cancelled) setWsState("open"); };
      source.onerror = () => { if (!cancelled) setWsState("reconnecting"); };
      source.onmessage = message => {
        if (cancelled) return;
        try {
          const event: unknown = JSON.parse(message.data);
          if (!isStreamEvent(event)) return;
          if (event.seq > lastSeqRef.current) lastSeqRef.current = event.seq;
          applyEvent(event, true);
        } catch { /* Ignore malformed stream messages. */ }
      };
    }
    const selectedRequest = selectedRequestRef.current?.id === activeId ? selectedRequestRef.current.promise : undefined;
    if (selectedRequest) selectedRequestRef.current = null;
    if (cached) connect();
    else void (selectedRequest ?? historyRequests.get(activeId, () =>
      timing.request(activeId, "selection", mark => codeApi.threadEvents(activeId, undefined, undefined, mark, "high"))
    )).then(page => {
      if (cancelled) return;
      const snapshot = historySnapshot(page);
      allEvents = snapshot.events.slice();
      for (const event of allEvents) if (event.seq > 0) { seen.add(event.seq); maxStoredSeq = Math.max(maxStoredSeq, event.seq); }
      currentLiveText = snapshot.liveText;
      currentApproval = snapshot.approval;
      size = snapshot.size;
      hasMore = snapshot.hasMore;
      beforeSeq = snapshot.nextBeforeSeq;
      lastSeqRef.current = snapshot.lastSeq;
      ready = true;
      setHasOlderEvents(hasMore);
      setHistoryLoadingThread(false);
      const loadedEvents = allEvents.slice();
      timing.expectCommit(activeId, loadedEvents);
      setEvents(loadedEvents);
      setLiveText(currentLiveText);
      approvalRef.current = currentApproval;
      setApproval(currentApproval);
      const acknowledged = new Set(allEvents.filter(event => event.kind === "user_prompt").map(event => String(event.payload.request_id ?? "")));
      if (acknowledged.size) removePending(activeId, acknowledged);
      for (const event of earlyEvents) applyEvent(event, true);
      connect();
    }).catch(err => {
      if (cancelled) return;
      setHistoryLoadingThread(false);
      setEventHistoryError(err instanceof Error ? err.message : "Could not load thread history.");
    });
    return () => {
      cancelled = true;
      abort.abort();
      if (ready && !coldTiming) replayCache.set(cacheKey, {
        events: allEvents.filter(event => event.seq > 0), lastSeq: lastSeqRef.current, size,
        hasMore, nextBeforeSeq: beforeSeq, liveText: currentLiveText, approval: currentApproval,
      });
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      if (completionTimer !== undefined) window.clearTimeout(completionTimer);
      source?.close();
      commandEventRef.current = null;
      clearApprovalRef.current = null;
      loadOlderRef.current = null;
      scrollAnchorRef.current = null;
    };
  }, [activeId, me.user.id, replayCache, historyRequests, refreshAll, historyRetry, timing, coldTiming]);

  useEffect(() => {
    if (!activeId || wsState !== "open" || !activeThread || manualDiffRef.current !== null || activeThread.runner_mode !== "agent37" || activeThread.sandbox_state !== "running") return;
    let cancelled = false;
    const request = ++diffRequestRef.current;
    void codeApi.getDiff(activeId).then((result) => {
      if (!cancelled && activeIdRef.current === activeId && request === diffRequestRef.current) setDiff(result);
    }).catch(() => {
      // A sleeping or disconnected runner cannot provide a live workspace diff.
    });
    return () => { cancelled = true; };
  }, [activeId, wsState, activeThread?.runner_mode, activeThread?.sandbox_state, diffRevision]);

  const sendCmd = useCallback(async (cmd: Record<string, unknown>) => {
    const id = activeIdRef.current;
    if (!id) return false;
    setError(null);
    try {
      const result = await codeApi.threadCommand(id, cmd);
      if (activeIdRef.current === id && result.event && isStreamEvent(result.event)) commandEventRef.current?.(result.event);
      return true;
    } catch (err) {
      if (activeIdRef.current === id) setError(friendlyError(err instanceof Error ? err.message : "Could not send command."));
      return false;
    }
  }, []);

  const ensureRunnerReady = useCallback(async (thread: ThreadRow, reportProgress = true) => {
    if (thread.runner_mode !== "agent37") throw new Error("This thread is read-only.");
    const existing = readinessRef.current.get(thread.id);
    if (existing) {
      if (reportProgress) setDelivery({ id: thread.id, phase: "connecting" });
      return existing;
    }
    const operation = (async () => {
      const alreadyReady = thread.sandbox_state === "running" && (await codeApi.threadReady(thread.id)).ready;
      if (alreadyReady) return;
      if (reportProgress && activeIdRef.current === thread.id) setDelivery({ id: thread.id, phase: "waking" });
      try {
        await codeApi.wakeThread(thread.id);
      } catch (err) {
        if (err instanceof Error && err.message.includes("compute_disk_limit")) void openDiskRecovery();
        throw err;
      }
      setThreads((prev) => prev.map((t) => t.id === thread.id ? { ...t, sandbox_state: "running" } : t));
      if (reportProgress && activeIdRef.current === thread.id) setDelivery({ id: thread.id, phase: "connecting" });
      for (let attempt = 0; attempt < 45 && activeIdRef.current === thread.id; attempt++) {
        if ((await codeApi.threadReady(thread.id)).ready) return;
        await new Promise<void>((resolve) => window.setTimeout(resolve, 1000));
      }
      throw new Error("The sandbox is still connecting. Try again.");
    })();
    readinessRef.current.set(thread.id, operation);
    try { await operation; }
    finally { if (readinessRef.current.get(thread.id) === operation) readinessRef.current.delete(thread.id); }
  }, []);

  const sendPromptText = useCallback(
    async (text: string) => {
      const clean = text.trim();
      const thread = activeThreadRef.current;
      if (!clean || !thread || sendingRef.current) return false;
      const requestId = crypto.randomUUID();
      const pending = { text: clean, afterEvent: eventCountRef.current, requestId };
      sendingRef.current = true;
      stickToBottom.current = true;
      setError(null);
      setDelivery({ id: thread.id, phase: thread.sandbox_state === "running" ? "sending" : "waking" });
      setPendingByThread(previous => ({
        ...previous, [thread.id]: [...(previous[thread.id] ?? []), pending],
      }));
      let sent = false;
      try {
        await ensureRunnerReady(thread);
        if (activeIdRef.current !== thread.id) return false;
        setDelivery({ id: thread.id, phase: "sending" });
        setDiff(null);
        const selection = selections[thread.id];
        sent = await sendCmd({ kind: "prompt", text: clean, request_id: requestId, selection });
        if (sent && thread.title === "New thread") {
          // Resolve only after acceptance. A manual rename during this fetch wins.
          void codeApi.getThread(thread.id).then(updated => {
            setThreads(rows => rows.map(row => row.id === thread.id && row.title === thread.title
              ? { ...row, title: updated.title } : row));
          }).catch(() => { /* The normal history refresh also resolves the title. */ });
        }
        if (sent && selection) {
          setThreads(rows => rows.map(row => row.id === thread.id
            ? { ...row, model: selection.model, reasoning_effort: selection.effort } : row));
          setSelections(previous => {
            const next = { ...previous };
            delete next[thread.id];
            return next;
          });
        }
        return sent;
      } catch (err) {
        if (activeIdRef.current === thread.id) setError(friendlyError(err instanceof Error ? err.message : "Could not send message. Try again."));
        return false;
      } finally {
        if (!sent) removePending(thread.id, new Set([requestId]));
        sendingRef.current = false;
        setDelivery(null);
      }
    },
    [ensureRunnerReady, sendCmd, selections, removePending],
  );

  async function rewindTurn(id: string) {
    const thread = activeThreadRef.current;
    if (!thread || sendingRef.current) return;
    if (!window.confirm("Rewind the latest turn? Files changed since its checkpoint will be restored. Changes made after that checkpoint may be lost.")) return;
    sendingRef.current = true;
    setError(null);
    try {
      setDelivery({ id: thread.id, phase: "rewinding" });
      await ensureRunnerReady(thread, false);
      if (activeIdRef.current === thread.id) {
        setRewindPending(id);
        if (!await sendCmd({ kind: "rewind", steps: 1 }) && activeIdRef.current === thread.id) setRewindPending(null);
      }
    } catch (err) {
      if (activeIdRef.current === thread.id) setError(friendlyError(err instanceof Error ? err.message : "Could not rewind turn."));
    } finally {
      sendingRef.current = false;
      setDelivery(null);
    }
  }

  useEffect(() => {
    if (sendingRef.current || !activeId || queuedPromptRef.current?.threadId !== activeId) return;
    const text = queuedPromptRef.current.text;
    queuedPromptRef.current = null;
    void sendPromptText(text).then((sent) => {
      if (!sent) setDrafts(previous => restoreDraft(previous, activeId, text));
    });
  }, [activeId, wsState, delivery, sendPromptText]);

  async function allThreadsForActions(repoId?: string): Promise<ThreadRow[]> {
    const result: ThreadRow[] = [];
    const seen = new Set<string>();
    let cursor: ThreadRow | undefined;
    for (;;) {
      const page = await codeApi.listThreads(cursor, repoId);
      const fresh = page.filter((thread) => !seen.has(thread.id));
      fresh.forEach((thread) => seen.add(thread.id));
      result.push(...fresh);
      if (page.length < 200) return result;
      if (!fresh.length) throw new Error("Thread history could not advance. Try again.");
      cursor = page[page.length - 1];
    }
  }

  function requestDeleteThread(thread: ThreadRow) {
    setDeleteError(null);
    setDeleteTarget({ label: thread.title, ids: [thread.id] });
  }

  async function requestDeleteProject(name: string | null) {
    setDeleteError(null);
    try {
      const all = await allThreadsForActions();
      const ids = all.filter((thread) => {
        if (name === null) return !thread.repo_id;
        const repo = repos.find((item) => item.id === thread.repo_id);
        return repo && repoKey(repo.full_name) === repoKey(name);
      }).map((thread) => thread.id);
      const repoIds = name === null ? [] : repos.filter((repo) => repoKey(repo.full_name) === repoKey(name)).map((repo) => repo.id);
      if (!ids.length && !repoIds.length) { setError("No matching project found."); return; }
      setDeleteTarget({ label: name ?? "No repository", ids, repoIds, project: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load project history.");
    }
  }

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

  async function openDiskRecovery() {
    setShowNewModal(false);
    setDiskRecovery(true);
    setRecoveryLoading(true);
    setDeleteError(null);
    try {
      const all = await allThreadsForActions();
      setRecoveryThreads(all.filter((thread) => thread.runner_mode === "agent37" && (thread.has_cloud_disk ?? !!thread.compute_expires_at)));
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Could not load cloud threads.");
    } finally { setRecoveryLoading(false); }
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

  async function handleRefreshDiff() {
    const thread = activeThreadRef.current;
    if (!thread || manualDiffRef.current !== null) return;
    const request = ++diffRequestRef.current;
    manualDiffRef.current = request;
    const current = () => activeIdRef.current === thread.id && request === diffRequestRef.current;
    setDiffLoading(true);
    setDiffError(null);
    try {
      await ensureRunnerReady(thread, false);
      if (!current()) return;
      const result = await codeApi.getDiff(thread.id);
      if (current()) setDiff(result);
    } catch (err) {
      if (current()) setDiffError(friendlyError(err instanceof Error ? err.message : "Could not load diff"));
    } finally {
      if (manualDiffRef.current === request) manualDiffRef.current = null;
      if (current()) setDiffLoading(false);
    }
  }

  const timeline = useMemo(() => buildTimeline(events, sentPrompts), [events, sentPrompts]);
  const archived = activeThread?.runner_mode === "local";
  const isRunning = !!activeThread
    && !archived && activeThread.sandbox_state === "running"
    && ["running", "streaming", "running_tools", "compacting", "awaiting_approval"].includes(activeThread.agent_state);
  const findings = useFindings(activeId ?? "", timeline, diff, sendPromptText, isRunning || !!sendPhase, diffLoading, () => void handleRefreshDiff());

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

  const lastResponse = timeline.at(-1)?.kind === "assistant" ? timeline.at(-1)?.id : undefined;
  const groups: TimelineItem[][] = [];
  for (const item of timeline) {
    const last = groups[groups.length - 1];
    if (item.kind === "tool" && last?.[0].kind === "tool") last.push(item);
    else groups.push([item]);
  }
  const isWide = view === "settings" || view === "onboarding";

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
        className={`code-shell${expanded && inspectorOpen && rightTab === "review" ? " is-expanded-review" : ""}${isWide ? " is-wide" : ""}${inspectorOpen ? " is-inspector-open" : ""}${sidebarCollapsed ? " is-sidebar-collapsed" : ""}`}
        data-input-mode={inputMode}
        onPointerDownCapture={() => setInputMode("pointer")}
        data-pane={view === "onboarding" ? "onboarding" : view === "settings" ? "settings" : mobilePane}
      >
        <aside className="code-sidebar">
          <div className="code-sidebar-head">
            <div className="code-brand-group"><AppMenuButton /><SuiteWordmark product="Code" /></div>
            <div className="code-row" style={{ gap: 4 }}>
              <button
                type="button"
                className="code-mini-btn"
                title="Collapse sidebar (⌘B)"
                aria-label="Collapse sidebar"
                onClick={() => setSidebarCollapsed(true)}
              >
                <CodeIcon name="sidebar" size={17} />
              </button>
            </div>
          </div>
          <div className="code-sidebar-actions">
            <button
              type="button"
              className="code-btn primary"
              onClick={() => setShowNewModal(true)}
            >
              <CodeIcon name="plus" size={16} /> New thread
            </button>
            <button
              type="button"
              className="code-btn"
              onClick={() => setView("onboarding")}
              title="Setup guide"
            >
              <CodeIcon name="book" size={16} /> Guide
            </button>
          </div>
          <ThreadHistory
            threads={threads}
            repos={repos}
            activeId={activeId}
            activePromptText={[...events.filter((event) => event.kind === "user_prompt").map((event) => String(event.payload.text ?? "")), ...sentPrompts.map((prompt) => prompt.text)].join("\n")}
            selected={view === "threads"}
            loaded={loaded}
            hasMore={hasMoreThreads}
            loadingMore={historyLoading}
            error={historyError}
            onLoadMore={() => void loadMoreThreads()}
            creating={creating}
            onNewThread={(repo) => void handleCreateThread(repo)}
            onRenameThread={async (id, title) => {
              await codeApi.renameThread(id, title);
              const rename = (rows: ThreadRow[]) => rows.map(row => row.id === id ? { ...row, title } : row);
              setThreads(rename);
              setRecoveryThreads(rename);
            }}
            onDeleteThread={requestDeleteThread}
            onDeleteProject={(name) => void requestDeleteProject(name)}
            onSelect={(id) => {
              if (id !== activeIdRef.current) {
                timing.select(id);
                startHistory(id);
              }
              setActiveId(id);
              setView("threads");
              setMobilePane("chat");
            }}
          />
          <button
            type="button"
            className="suite-settings-entry"
            aria-current={view === "settings" ? "page" : undefined}
            onClick={() => setView("settings")}
          >
            <CodeIcon name="settings" size={17} /> Settings &amp; keys
          </button>
        </aside>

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
          <main className="code-settings-pane">
            <header className="code-topbar code-guide-header">
              <div className="code-brand-group"><AppMenuButton /><SuiteWordmark product="Code" /></div>
              <strong>Settings</strong>
            </header>
            {sidebarCollapsed && (
              <div>
                <button type="button" className="code-mini-btn" title="Expand sidebar (⌘B)" onClick={() => setSidebarCollapsed(false)}>
                  ◧ Show sidebar
                </button>
              </div>
            )}
            {error && <div className="code-card approval">{error}</div>}
            <section className="code-section">
              <h3>Appearance (Prefill Theme)</h3>
              <MotionSetting />
              <div className="code-row">
                {THEME_OPTIONS.map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={`code-file-chip${theme === t ? " is-active" : ""}`}
                    onClick={() => { beginThemeChange(); setTheme(t); }}
                  >
                    {t === "latte" ? "Catppuccin Latte" : t}
                  </button>
                ))}
              </div>
            </section>

            <section className="code-section">
              <h3>BYOK Model Providers &amp; AI Gateways (0% Markup)</h3>
              <div className="code-row" style={{ marginBottom: 8 }}>
                <select className="code-select" value={newKeyProvider} onChange={(e) => setNewKeyProvider(e.target.value)}>
                  {MODEL_PROVIDERS.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
                  <option value="github">GitHub Token (private repos &amp; PRs)</option>
                </select>
                <input
                  type="password"
                  className="code-input"
                  placeholder="Paste API / gateway / GitHub key (AES-256-GCM)"
                  value={newKeyValue}
                  onChange={(e) => setNewKeyValue(e.target.value)}
                />
                <button
                  type="button"
                  className="code-btn primary"
                  onClick={async () => {
                    if (!newKeyValue.trim()) return;
                    await codeApi.upsertProvider({
                      provider: newKeyProvider,
                      api_key: newKeyValue.trim(),
                      base_url: newKeyBaseUrl.trim() || undefined,
                      is_default: newKeyProvider !== "github",
                    });
                    setNewKeyValue("");
                    setNewKeyBaseUrl("");
                    await refreshSettings();
                  }}
                >
                  Save Key
                </button>
              </div>
              {(newKeyProvider === "cloudflare" || newKeyProvider === "custom" || newKeyProvider === "vercel") && (
                <input
                  className="code-input"
                  style={{ width: "100%", marginBottom: 10 }}
                  placeholder={
                    newKeyProvider === "cloudflare"
                      ? "https://gateway.ai.cloudflare.com/v1/<account_id>/<gateway>/compat"
                      : "Optional gateway base URL override (e.g. https://ai-gateway.vercel.sh/v1)"
                  }
                  value={newKeyBaseUrl}
                  onChange={(e) => setNewKeyBaseUrl(e.target.value)}
                />
              )}
              {providers.map((p) => (
                <div key={p.id} className="code-row" style={{ justifyContent: "space-between", padding: "6px 0" }}>
                  <span>{p.provider} ({p.label}) {p.is_default ? "· default" : ""}</span>
                  <button
                    type="button"
                    className="code-btn danger"
                    onClick={async () => {
                      await codeApi.deleteProvider(p.id);
                      await refreshSettings();
                    }}
                  >
                    Remove
                  </button>
                </div>
              ))}
            </section>

            <section className="code-section">
              <h3>Cloud workspaces</h3>
              <button type="button" className="code-btn" onClick={() => void openDiskRecovery()}>Manage cloud workspaces</button>
            </section>
            <section className="code-section">
              <h3>GitHub Repositories</h3>
              <div className="code-row" style={{ marginBottom: 12 }}>
                <RepoPicker repos={repos} value={repoInput} onChange={setRepoInput} />
                <input
                  className="code-input"
                  placeholder="Optional setup script (e.g. pnpm install)"
                  value={repoSetupInput}
                  onChange={(e) => setRepoSetupInput(e.target.value)}
                />
                <button
                  type="button"
                  className="code-btn primary"
                  disabled={!validRepoName(repoInput)}
                  onClick={async () => {
                    setError(null);
                    try {
                      const name = cleanRepoName(repoInput);
                      const existing = findSavedRepo(repos, name);
                      if (!existing || repoSetupInput.trim()) {
                        await codeApi.upsertRepo({
                          github_repo_id: existing?.github_repo_id ?? newLocalRepoId(),
                          full_name: existing?.full_name ?? name,
                          default_branch: existing?.default_branch,
                          private: existing?.private,
                          setup_script: repoSetupInput.trim() || undefined,
                        });
                      }
                      setRepoInput("");
                      setRepoSetupInput("");
                      await refreshSettings();
                    } catch (err) {
                      setError(err instanceof Error ? err.message : "Could not save repository");
                    }
                  }}
                >
                  Add Repo
                </button>
              </div>
              {uniqueRepos(repos).map((r) => (
                <div key={r.id} className="code-row" style={{ justifyContent: "space-between", padding: "4px 0", fontSize: 13 }}>
                  <span>{r.full_name} <span style={{ color: "var(--color-muted)" }}>({r.default_branch})</span></span>
                  {r.setup_script && <code className="code-inline">{r.setup_script}</code>}
                </div>
              ))}
            </section>

            {usage && (
              <section className="code-section">
                <h3>Usage &amp; Credits</h3>
                <div className="code-row" style={{ gap: 24, fontSize: 13 }}>
                  <span>Credits: ${(usage.balance_micros / 1_000_000).toFixed(2)}</span>
                  <span>Input: {usage.total_input_tok.toLocaleString()} tok</span>
                  <span>Output: {usage.total_output_tok.toLocaleString()} tok</span>
                  <span>Sandbox: {Math.round(usage.sandbox_active_s / 60)} min</span>
                </div>
              </section>
            )}
          </main>
        ) : (
          <>
            <main className="code-main">
              <header className="code-topbar">
                <div className="code-row" style={{ minWidth: 0 }}>
                  <span className={`code-mobile-brand${sidebarCollapsed ? " is-sidebar-collapsed" : ""}`}><AppMenuButton /><SuiteWordmark product="Code" /></span>
                  {sidebarCollapsed && (
                    <button
                      type="button"
                      className="code-mini-btn"
                      title="Expand sidebar (⌘B)"
                      aria-label="Expand sidebar"
                      onClick={() => setSidebarCollapsed(false)}
                    >
                      <CodeIcon name="sidebar" />
                    </button>
                  )}
                  <strong className="code-topbar-title">{activeThread?.title ?? "Workspace"}</strong>
                  {activeThread && !archived && (
                    <span className="code-topbar-meta" role="img" title={`Sandbox ${activeThread.sandbox_state}; connection ${wsState}`} aria-label={`Sandbox ${activeThread.sandbox_state}; connection ${wsState}`}>
                      <span className={`code-connection-dot ${wsState === "open" ? "is-connected" : ""}`} />
                      <span className="code-topbar-status-text">{wsState === "open" ? `Sandbox ${activeThread.sandbox_state}` : wsState}</span>
                    </span>
                  )}
                </div>
                {activeThread && !archived && (
                  <div className="code-row">
                    <button
                      type="button"
                      className="code-btn code-inspector-toggle"
                      aria-expanded={inspectorOpen}
                      aria-keyshortcuts="Control+Shift+E Meta+Shift+E"
                      onClick={() => {
                        if (inspectorOpen) closeInspector();
                        else openInspector();
                      }}
                    >
                      <CodeIcon name="panel" size={16} /> {inspectorOpen ? "Hide review" : "Review"}
                    </button>
                  </div>
                )}
              </header>

              <div className="code-stream" ref={streamRef} onScroll={(e) => {
                const el = e.currentTarget;
                stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
              }}>
                {hasOlderEvents && <div className="code-row">
                  <button type="button" className="code-btn" disabled={olderLoading} onClick={() => loadOlderRef.current?.()}>
                    {olderLoading ? "Loading older messages…" : "Load older messages"}
                  </button>
                </div>}
                {historyLoadingThread && !sentPrompts.length && <div className="code-progress" role="status"><span aria-hidden="true" />Loading conversation</div>}
                {eventHistoryError && <div className="code-card approval" role="alert">
                  {eventHistoryError}{" "}
                  <button type="button" className="code-btn" onClick={() => {
                    if (hasOlderEvents) loadOlderRef.current?.();
                    else setHistoryRetry(value => value + 1);
                  }}>Retry</button>
                </div>}
                {!archived && !historyLoadingThread && !eventHistoryError && !events.length && !sentPrompts.length && !liveText && !approval && !error && (
                  <div className="code-welcome">
                    <div className="code-welcome-mark"><CodeIcon name="terminal" size={30} /></div>
                    <div className="code-welcome-kicker">Prefill Code</div>
                    <h1>What should we build?</h1>
                    <p>Describe a task and your coding agent can explore the workspace, make changes, and run checks.</p>
                    <div className="code-suggestions">
                      {([
                        ["spark", "Build a feature", "Implement a feature in this repository."],
                        ["bug", "Fix a bug", "Investigate and fix a bug in this repository."],
                        ["test", "Run tests", "Run the test suite and investigate any failures."],
                      ] as const).map(([icon, title, text]) => (
                        <button key={title} type="button" onClick={() => { setPrompt(text); composerRef.current?.focus(); }}>
                          <CodeIcon name={icon} size={18} /><span>{title}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {groups.map((group, index) => {
                  const item = group[0];
                  return item.kind === "user" ? (
                    <div key={item.id} className="code-card user">
                      {item.body}
                    </div>
                  ) : item.kind === "tool" ? (
                    <ToolActivity key={item.id} items={group} elapsed={groups[index + 1]?.[0].elapsed}
                      live={index === groups.length - 1 && isRunning} />
                  ) : item.kind === "assistant" ? (
                    <div key={item.id} className="code-response-turn">
                      {item.elapsed && groups[index - 1]?.[0].kind !== "tool" &&
                        <div className="response-duration">{item.elapsed}</div>}
                      <ResponseCard text={item.body} stats={item.stats} />
                      {!!item.changes?.length && <TurnChanges changes={item.changes} patches={item.patches} />}
                      {!archived && item.id === lastResponse && !isRunning && rewindPending !== item.id && (
                        <button type="button" className="code-turn-action" disabled={!!sendPhase} onClick={() => void rewindTurn(item.id)}>Undo turn</button>
                      )}
                    </div>
                  ) : (
                    <StatusCard key={item.id} title={item.title} body={item.body} />
                  );
                })}
                {error && <div className="code-card approval" role="alert">{error}</div>}
                {!error && !approval && !liveText && (sendPhase || sentPrompts.length > 0 || (isRunning && timeline.at(-1)?.status !== "running")) && (
                  !sendPhase && activeThread?.agent_state === "streaming" ? <Thinking key={activeThread.id} /> :
                  <div className="code-progress" role="status">
                    <span aria-hidden="true" />
                    {sendPhase === "waking" ? "Starting workspace" : sendPhase === "connecting" ? "Preparing workspace"
                      : sendPhase === "rewinding" ? "Restoring checkpoint" : sendPhase === "sending" ? "Sending" : "Working"}
                  </div>
                )}
                {liveText && (
                  <ResponseCard text={liveText} streaming />
                )}
                {!archived && activeThread?.pr_number && activeThread.pr_url?.startsWith("https://github.com/") && (
                  <div className="code-row code-thread-pr">
                    <a href={activeThread.pr_url} target="_blank" rel="noreferrer">Pull request #{activeThread.pr_number} ↗</a>
                    <button type="button" className="code-turn-action" onClick={() => {
                      setRightTab("review"); openInspector();
                      requestAnimationFrame(() => inspectorRef.current?.querySelector<HTMLButtonElement>(".code-pr-trigger")?.click());
                    }}>Checks and comments</button>
                  </div>
                )}
                {diff && !isRunning && <WorkspaceChanges diff={diff} onReview={() => {
                  setRightTab("review");
                  openInspector();
                }} />}
                {!archived && approval && (
                  <div className="code-card approval">
                    <div className="code-label">Approval required · {approval.risk}</div>
                    <div style={{ margin: "6px 0 10px", fontFamily: "var(--font-mono)", fontSize: 12.5 }}>
                      {approval.name}: {approval.preview}
                    </div>
                    <div className="code-row">
                      <button
                        type="button"
                        className="code-btn primary"
                        onClick={async () => {
                          if (await sendCmd({ kind: "approve", tool_use_id: approval.id })) clearApprovalRef.current?.(approval.id);
                        }}
                      >
                        Allow once
                      </button>
                      <button
                        type="button"
                        className="code-btn"
                        onClick={async () => {
                          if (await sendCmd({ kind: "approve_session", tool_use_id: approval.id })) clearApprovalRef.current?.(approval.id);
                        }}
                      >
                        Allow session
                      </button>
                      <button
                        type="button"
                        className="code-btn danger"
                        onClick={async () => {
                          if (await sendCmd({ kind: "deny", tool_use_id: approval.id, reason: "Denied by user" })) clearApprovalRef.current?.(approval.id);
                        }}
                      >
                        Deny
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {archived ? <div className="code-composer">Read-only history. Start a cloud thread from the sidebar.</div> : <form
                className="code-composer"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!prompt.trim() || (activeId && selections[activeId] && !selections[activeId].model.trim())) return;
                  if (!activeId || sendingRef.current) return;
                  const submitted = prompt;
                  setPrompt("");
                  if (!await sendPromptText(submitted)) {
                    setDrafts(previous => restoreDraft(previous, activeId, submitted));
                  }
                }}
              >
                <div className="code-compose-box">
                  <textarea
                    ref={composerRef}
                    className="code-compose-input"
                    aria-label="Message Prefill Code"
                    placeholder="Ask Prefill Code to do something…"
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    rows={1}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        e.currentTarget.form?.requestSubmit();
                      }
                    }}
                  />
                  <div className="code-compose-footer">
                    {!activeThread ? (
                      <span>No thread selected</span>
                    ) : (
                      <fieldset className="code-compose-model" disabled={isRunning || !!sendPhase} key={activeThread.id}>
                        <ModelPicker compact providers={providers}
                          value={selections[activeThread.id] ?? { provider: activeThread.provider, model: activeThread.model, effort: activeThread.reasoning_effort }}
                          onChange={choice => setSelections(prev => ({ ...prev, [activeThread.id]: choice }))} />
                      </fieldset>
                    )}
                    <div className="code-row">
                      {isRunning && <button type="button" className="code-btn" onClick={() => sendCmd({ kind: "cancel" })}>Stop</button>}
                      <button type="submit" className="code-send" aria-label="Send message" disabled={!prompt.trim() || !activeThread || !!delivery || !(selections[activeThread.id]?.model ?? activeThread.model).trim()}>
                        <CodeIcon name="arrow" size={17} />
                      </button>
                    </div>
                  </div>
                </div>
                <div className="code-compose-hint">Enter to send <span>·</span> Shift + Enter for a new line</div>
              </form>}
            </main>

            {inspectorOpen && <button type="button" className="code-inspector-backdrop" tabIndex={-1} aria-label="Close review panel" onClick={closeInspector} />}
            <section className="code-diff-pane" ref={inspectorRef} aria-label="Review and live portal"
              role={inspectorOpen && window.matchMedia("(min-width: 820px) and (max-width: 1179px)").matches ? "dialog" : "region"}
              aria-modal={inspectorOpen && window.matchMedia("(min-width: 820px) and (max-width: 1179px)").matches ? true : undefined}>
              {!(expanded && rightTab === "review") && <div className="code-resize" role="separator" aria-label="Resize inspector" aria-orientation="vertical"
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
              <div className="code-topbar">
                <div className="code-row">
                  <button
                    type="button"
                    aria-pressed={rightTab === "review"} className={`code-file-chip${rightTab === "review" ? " is-active" : ""}`}
                    onClick={() => setRightTab("review")}
                  >
                    Changes
                  </button>
                  <button type="button" aria-pressed={rightTab === "findings"} className={`code-file-chip${rightTab === "findings" ? " is-active" : ""}`} onClick={() => setRightTab("findings")}>
                    Findings{findings.count ? " " + findings.count : ""}
                  </button>
                  <button
                    type="button"
                    aria-pressed={rightTab === "portal"} className={`code-file-chip${rightTab === "portal" ? " is-active" : ""}`}
                    onClick={() => setRightTab("portal")}
                  >
                    Live Portal
                  </button>
                </div>
                {!archived && activeThread?.repo_id && <PrPanel latestResponse={[...timeline].reverse().find(item => item.kind === "assistant")?.body} key={activeThread.id} thread={activeThread} diff={diff} onSendReview={sendPromptText} onCreated={refreshAll} />}
                {rightTab === "review" && <button type="button" className="code-mini-btn code-expand" onClick={() => setExpanded(v => !v)}
                  aria-label={expanded ? "Restore review panel" : "Expand review panel"} title={expanded ? "Restore review panel" : "Expand review panel"}>
                  <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                    <path d={expanded ? "M2 7h5V2m6 16v-5h5M7 7 2 2m11 11 5 5" : "M2 8V2h6m4 16h6v-6M2 2l6 6m10 10-6-6"} />
                  </svg>
                </button>}
                <button type="button" className="code-mini-btn code-inspector-close" aria-label="Close review panel" onClick={closeInspector}>
                  <CodeIcon name="close" size={16} />
                </button>
              </div>
              {archived ? <p className="code-sidebar-empty">Review is unavailable for archived threads.</p> : rightTab === "review" ? (
                <ReviewPanel reviewerInitial={me.user.email[0]} key={activeId} threadId={activeId ?? undefined} expanded={expanded} target={target} renderFinding={findings.render} findingKeys={findings.keys}
                  diff={diff}
                  loading={diffLoading}
                  error={diffError}
                  onRefresh={() => void handleRefreshDiff()}
                  onSendReview={(reviewPrompt) => sendPromptText(reviewPrompt)}
                />
              ) : rightTab === "findings" ? findings.panel : activeId ? (
                <PortalPanel threadId={activeId} onVisualComment={(note) => {
                  void sendPromptText(note).then((sent) => {
                    if (!sent) {
                      setPrompt((draft) => draft ? `${draft}\n\n${note}` : note);
                      setMobilePane("chat");
                    }
                  });
                }} />
              ) : (
                <div style={{ padding: 16, fontSize: 12.5, color: "var(--color-muted)" }}>
                  Select a thread to open its Portal.
                </div>
              )}
            </section>
          </>
        )}

        <nav className="code-mobile-bar" aria-label="Code navigation">
          <button
            type="button"
            className={`code-mobile-tab${view === "threads" && mobilePane === "threads" ? " is-active" : ""}`}
            onClick={() => {
              setInspectorOpen(false);
              setView("threads");
              setMobilePane("threads");
            }}
          >
            Threads
          </button>
          <button
            type="button"
            className={`code-mobile-tab${(view === "threads" && mobilePane === "chat") || view === "onboarding" ? " is-active" : ""}`}
            onClick={() => {
              setInspectorOpen(false);
              setView(threads.length ? "threads" : "onboarding");
              setMobilePane("chat");
            }}
          >
            {threads.length ? "Chat" : "Guide"}
          </button>
          <button
            type="button"
            disabled={archived}
            className={`code-mobile-tab${view === "threads" && mobilePane === "inspector" ? " is-active" : ""}`}
            onClick={() => {
              setView("threads");
              openInspector();
            }}
          >
            Review
          </button>
          <button
            type="button"
            className={`code-mobile-tab${view === "settings" ? " is-active" : ""}`}
            onClick={() => { setInspectorOpen(false); setMobilePane("chat"); setView("settings"); }}
          >
            Settings
          </button>
        </nav>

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
        {deleteTarget && (
          <div className="code-modal-backdrop">
            <div className="code-modal" role="dialog" aria-modal="true" data-code-action-dialog aria-labelledby="code-delete-title">
              <h2 id="code-delete-title">{deleteTarget.project ? "Delete project?" : "Delete thread?"}</h2>
              <p className="code-modal-description">
                {deleteTarget.project ? `Permanently delete “${deleteTarget.label}”, its saved project settings, and ${deleteTarget.ids.length} thread(s)? GitHub repositories will remain unchanged.` : `Permanently delete “${deleteTarget.label}”?`}
                {" "}Cloud workspaces and uncommitted files will be removed. This cannot be undone.
              </p>
              {deleteError && <p role="alert">{deleteError}</p>}
              <div className="code-row" style={{ justifyContent: "flex-end" }}>
                <button type="button" className="code-btn" disabled={deleteBusy} onClick={() => setDeleteTarget(null)}>Cancel</button>
                <button type="button" className="code-btn code-delete-confirm" disabled={deleteBusy} onClick={() => void confirmDelete()}>{deleteBusy ? "Deleting…" : "Delete permanently"}</button>
              </div>
            </div>
          </div>
        )}
        {showNewModal && (
          <div className="code-modal-backdrop" onClick={() => setShowNewModal(false)}>
            <div className="code-modal" ref={modalRef} role="dialog" aria-modal="true" aria-labelledby="code-new-thread-title" onClick={(e) => e.stopPropagation()}>
              <h2 id="code-new-thread-title">New coding thread</h2>
              <p className="code-modal-description">Choose a workspace and model for your coding task.</p>
              <label className="code-field-label">
                Thread title <span>(optional)</span>
                <input className="code-input" value={newTitle} maxLength={100} onChange={(e) => setNewTitle(e.target.value)} placeholder="Auto-generated from your first prompt" />
              </label>
              <div className="code-new-repo-fields">
                <div className="code-field-label">
                  <div>GitHub repository</div>
                  <div>
                    <RepoPicker repos={repos} value={newRepoSlug} onChange={(name, repo) => {
                      setNewRepoSlug(name);
                      if (repo) setNewBranch(repo.default_branch || "main");
                    }} />
                  </div>
                </div>
                <label className="code-field-label">
                  Base branch
                  <input
                    className="code-input"
                    placeholder="main"
                    value={newBranch}
                    onChange={(e) => setNewBranch(e.target.value)}
                  />
                </label>
              </div>
                <label className="code-field-label">
                  Cloud machine
                  <select className="code-select" value={newWeight} onChange={(e) => setNewWeight(Number(e.target.value))}>
                    {[1, 2, 4].filter((weight) => weight <= maxWeight).map((weight) => (
                      <option key={weight} value={weight}>
                        {weight * 2} vCPU · {weight * 4} GB RAM · {weight}× compute
                      </option>
                    ))}
                  </select>
                  <small>Machine size stays fixed while its disk is retained.</small>
                  {diskUsage && <small>{diskUsage.used} of {diskUsage.limit} cloud workspace slots used. Sleeping workspaces count toward this limit.</small>}
                </label>
              {diskUsage && diskUsage.used > 0 && (
                <button type="button" className="code-btn" onClick={() => void openDiskRecovery()}>Manage cloud workspaces</button>
              )}
                <label className="code-file-chip">
                  <input type="checkbox" checked={temporaryWorkspace} onChange={(e) => setTemporaryWorkspace(e.target.checked)} />
                  Automatically clean up after {retentionHours / 24} days asleep
                </label>
              {temporaryWorkspace && (
                <small>Cleanup permanently deletes workspace files, including unpushed changes. Thread history is kept.</small>
              )}
              <ModelPicker
                value={{ provider: newProvider, model: newModel, effort: newEffort }}
                providers={providers}
                onChange={({ provider, model, effort }) => {
                  setNewProvider(provider);
                  setNewModel(model);
                  setNewEffort(effort);
                }}
              />
              <textarea
                className="code-textarea"
                placeholder="Initial task prompt (optional)"
                value={newPrompt}
                onChange={(e) => setNewPrompt(e.target.value)}
              />
              {error && <div role="alert">{error}</div>}
              <div className="code-row code-new-thread-actions" style={{ justifyContent: "flex-end" }}>
                <button type="button" className="code-btn" onClick={() => setShowNewModal(false)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="code-btn primary"
                  disabled={creating || !newModel.trim() || (!!newRepoSlug.trim() && !validRepoName(newRepoSlug))}
                  onClick={() => void handleCreateThread()}
                >
                  {creating ? "Starting..." : "Start thread"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
      {timing.enabled && <ThreadTimingPanel rows={timingRows} coldOnly={coldOnly} onColdOnly={setColdOnly} />}
    </>
  );
}
