import { useCallback, useEffect, useRef, useState } from "react";
import {
  codeApi,
  type GitDiffResult,
  type ProviderRow,
  type RepoRow,
  type RunnerRow,
  type StreamEvent,
  type ThreadRow,
  type UsageSummary,
} from "./api";
import { MarkdownView } from "./MarkdownView";
import { PortalPanel } from "./PortalPanel";
import { ReviewPanel } from "./ReviewPanel";
import "./code.css";

interface PendingApproval {
  id: string;
  name: string;
  risk: string;
  preview: string;
}

interface TimelineItem {
  id: string;
  kind: "user" | "assistant" | "thinking" | "tool" | "status";
  title?: string;
  body: string;
  status?: "running" | "ok" | "error";
}

function buildTimeline(events: StreamEvent[]): TimelineItem[] {
  const items: TimelineItem[] = [];
  const toolIndex = new Map<string, number>();

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const p = ev.payload;
    if (ev.kind === "tool_start") {
      const id = String(p.id ?? i);
      toolIndex.set(id, items.length);
      items.push({
        id: `tool-${id}`,
        kind: "tool",
        title: String(p.name ?? "tool"),
        body: "",
        status: "running",
      });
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
        items.push({
          id: `tool-fin-${i}`,
          kind: "tool",
          title: id || "tool",
          body: content,
          status: isErr ? "error" : "ok",
        });
      }
    } else if (ev.kind === "done") {
      const summary = p.summary as { final_text?: string } | undefined;
      if (summary?.final_text) {
        items.push({ id: `done-${i}`, kind: "assistant", body: summary.final_text });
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
  return items;
}

export function CodeApp() {
  const [unauth, setUnauth] = useState(false);
  const [view, setView] = useState<"threads" | "settings">("threads");
  const [rightTab, setRightTab] = useState<"review" | "portal">("review");
  const [threads, setThreads] = useState<ThreadRow[]>([]);
  const [repos, setRepos] = useState<RepoRow[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [events, setEvents] = useState<StreamEvent[]>([]);
  const [sentPrompts, setSentPrompts] = useState<string[]>([]);
  const [liveText, setLiveText] = useState("");
  const [liveThinking, setLiveThinking] = useState("");
  const [approval, setApproval] = useState<PendingApproval | null>(null);
  const [prompt, setPrompt] = useState("");
  const [diff, setDiff] = useState<GitDiffResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [showNewModal, setShowNewModal] = useState(false);
  const [newMode, setNewMode] = useState<"agent37" | "local">("agent37");
  const [newRepoId, setNewRepoId] = useState<string>("");
  const [newRepoSlug, setNewRepoSlug] = useState("");
  const [newBranch, setNewBranch] = useState("main");
  const [newProvider, setNewProvider] = useState("anthropic");
  const [newModel, setNewModel] = useState("claude-sonnet-4-5");
  const [newPrompt, setNewPrompt] = useState("");
  const [creating, setCreating] = useState(false);

  const [providers, setProviders] = useState<ProviderRow[]>([]);
  const [runners, setRunners] = useState<RunnerRow[]>([]);
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [newKeyProvider, setNewKeyProvider] = useState("anthropic");
  const [newKeyValue, setNewKeyValue] = useState("");
  const [newRunnerName, setNewRunnerName] = useState("");
  const [createdRunnerToken, setCreatedRunnerToken] = useState<string | null>(null);
  const [repoInput, setRepoInput] = useState("");
  const [repoSetupInput, setRepoSetupInput] = useState("");
  const wsRef = useRef<WebSocket | null>(null);
  const queuedPromptRef = useRef<string | null>(null);

  const activeThread = threads.find((t) => t.id === activeId) ?? null;

  const refreshThreads = useCallback(async () => {
    try {
      const [list, repoList] = await Promise.all([codeApi.listThreads(), codeApi.listRepos()]);
      setUnauth(false);
      setThreads(list);
      setRepos(repoList);
      setActiveId((prev) => prev ?? (list[0]?.id ?? null));
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to load threads";
      if (msg.toLowerCase().includes("unauth") || msg.includes("401")) {
        setUnauth(true);
      } else {
        setError(msg);
      }
    }
  }, []);

  async function refreshSettings() {
    try {
      const [p, r, u, rp] = await Promise.all([
        codeApi.listProviders(),
        codeApi.listRunners(),
        codeApi.getUsage(),
        codeApi.listRepos(),
      ]);
      setProviders(p);
      setRunners(r);
      setUsage(u);
      setRepos(rp);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load settings");
    }
  }

  useEffect(() => {
    void refreshThreads();
  }, [refreshThreads]);

  useEffect(() => {
    if (view === "settings") void refreshSettings();
  }, [view]);

  useEffect(() => {
    if (!activeId) return;
    setEvents([]);
    setSentPrompts([]);
    setLiveText("");
    setLiveThinking("");
    setApproval(null);
    setDiff(null);

    const ws = new WebSocket(codeApi.threadWsUrl(activeId, 0));
    wsRef.current = ws;
    ws.onopen = () => {
      if (queuedPromptRef.current) {
        const text = queuedPromptRef.current;
        queuedPromptRef.current = null;
        ws.send(JSON.stringify({ kind: "prompt", text }));
        setSentPrompts((prev) => [...prev, text]);
      }
    };
    ws.onmessage = (msg) => {
      try {
        const ev = JSON.parse(msg.data as string) as StreamEvent;
        if (ev.kind === "text_delta") {
          setLiveText((prev) => prev + String(ev.payload.text ?? ""));
          return;
        }
        if (ev.kind === "thinking_delta") {
          setLiveThinking((prev) => prev + String(ev.payload.text ?? ""));
          return;
        }
        if (ev.kind === "done") {
          setLiveText("");
          setLiveThinking("");
          void refreshThreads();
        }
        if (ev.kind === "approval_required") {
          setApproval({
            id: String(ev.payload.id ?? ""),
            name: String(ev.payload.name ?? ""),
            risk: String(ev.payload.risk ?? "write"),
            preview: String(ev.payload.preview ?? ""),
          });
        }
        setEvents((prev) => [...prev, ev]);
      } catch {
        // ignore malformed frame
      }
    };
    return () => {
      ws.close();
      wsRef.current = null;
    };
  }, [activeId, refreshThreads]);

  const sendCmd = useCallback((cmd: Record<string, unknown>) => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      setError("Runner socket not connected yet — wake sandbox or start `ruy runner`.");
      return;
    }
    setError(null);
    wsRef.current.send(JSON.stringify(cmd));
  }, []);

  const sendPromptText = useCallback(
    (text: string) => {
      const clean = text.trim();
      if (!clean) return;
      setSentPrompts((prev) => [...prev, clean]);
      sendCmd({ kind: "prompt", text: clean });
    },
    [sendCmd],
  );

  async function handleCreateThread() {
    setCreating(true);
    setError(null);
    try {
      let repoId: string | null = newRepoId || null;
      if (!repoId && newRepoSlug.trim().includes("/")) {
        const saved = await codeApi.upsertRepo({
          github_repo_id: Math.floor(Date.now() / 1000),
          full_name: newRepoSlug.trim(),
          default_branch: newBranch.trim() || "main",
        });
        repoId = saved.id;
      }
      const title =
        newPrompt.trim().slice(0, 60) ||
        newRepoSlug.trim() ||
        `Thread ${threads.length + 1}`;
      const created = await codeApi.createThread({
        title,
        repo_id: repoId,
        base_branch: newBranch.trim() || "main",
        runner_mode: newMode,
        provider: newProvider,
        model: newModel,
      });
      if (newPrompt.trim()) queuedPromptRef.current = newPrompt.trim();
      setThreads((prev) => [created, ...prev]);
      setActiveId(created.id);
      setShowNewModal(false);
      setNewPrompt("");
      setView("threads");
      if (newMode === "agent37") {
        await codeApi.wakeThread(created.id);
        await refreshThreads();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start thread");
    } finally {
      setCreating(false);
    }
  }

  async function handleRefreshDiff() {
    if (!activeId) return;
    try {
      setError(null);
      setDiff(await codeApi.getDiff(activeId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load diff (is runner online?)");
    }
  }

  async function handleWake() {
    if (!activeId) return;
    try {
      setError(null);
      await codeApi.wakeThread(activeId);
      await refreshThreads();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to wake sandbox");
    }
  }

  async function handleOpenPr() {
    if (!activeThread) return;
    try {
      const res = await codeApi.createPr(activeThread.id, { title: activeThread.title });
      if (res.pr_url) window.open(res.pr_url, "_blank", "noopener,noreferrer");
      await refreshThreads();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create PR");
    }
  }

  if (unauth) {
    return (
      <div className="code-auth-gate">
        <div className="code-auth-card">
          <div className="code-brand" style={{ justifyContent: "center", marginBottom: 12, fontSize: 16 }}>
            <span className="code-brand-dot" />
            prefill code
          </div>
          <p style={{ fontSize: 13, color: "#8b949e", marginBottom: 18 }}>
            Sign in with your Prefill account to launch cloud Agent37 sandboxes, connect local <code>ruy</code> runners, and manage BYOK keys.
          </p>
          <div className="code-row" style={{ justifyContent: "center" }}>
            <a className="code-btn primary" href="/notes/">
              Sign in with Prefill
            </a>
            <button type="button" className="code-btn" onClick={() => void refreshThreads()}>
              Retry
            </button>
          </div>
        </div>
      </div>
    );
  }

  const timeline = buildTimeline(events);

  return (
    <div className={`code-shell${view === "settings" ? " is-settings" : ""}`}>
      <aside className="code-sidebar">
        <div className="code-sidebar-head">
          <span className="code-brand">
            <span className="code-brand-dot" />
            prefill code
          </span>
          <button
            type="button"
            className="code-btn"
            onClick={() => setView(view === "settings" ? "threads" : "settings")}
          >
            {view === "settings" ? "Threads" : "Settings"}
          </button>
        </div>
        <div style={{ padding: "8px 10px" }}>
          <button
            type="button"
            className="code-btn primary"
            style={{ width: "100%" }}
            onClick={() => setShowNewModal(true)}
          >
            + New Thread
          </button>
        </div>
        <div className="code-thread-list">
          {threads.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`code-thread-item${t.id === activeId && view === "threads" ? " is-active" : ""}`}
              onClick={() => {
                setActiveId(t.id);
                setView("threads");
              }}
            >
              <div className="code-thread-title">{t.title}</div>
              <div className="code-thread-meta">
                <span className={`code-pill ${t.agent_state}`}>{t.agent_state}</span>
                <span>{t.runner_mode === "agent37" ? "Cloud" : "Local"}</span>
                {t.branch_name && <span>{t.branch_name}</span>}
              </div>
            </button>
          ))}
        </div>
      </aside>

      {view === "settings" ? (
        <main className="code-settings-pane">
          {error && <div className="code-card approval">{error}</div>}
          <section className="code-section">
            <h3>BYOK Model Providers (0% Markup)</h3>
            <div className="code-row" style={{ marginBottom: 12 }}>
              <select className="code-select" value={newKeyProvider} onChange={(e) => setNewKeyProvider(e.target.value)}>
                {["anthropic", "openai", "gemini", "openrouter", "deepseek", "xai", "opencode-go"].map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
              <input
                type="password"
                className="code-input"
                placeholder="Paste provider API key (encrypted with AES-256-GCM)"
                value={newKeyValue}
                onChange={(e) => setNewKeyValue(e.target.value)}
              />
              <button
                type="button"
                className="code-btn primary"
                onClick={async () => {
                  if (!newKeyValue.trim()) return;
                  await codeApi.upsertProvider({ provider: newKeyProvider, api_key: newKeyValue, is_default: true });
                  setNewKeyValue("");
                  await refreshSettings();
                }}
              >
                Save Key
              </button>
            </div>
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
            <h3>GitHub Repositories</h3>
            <div className="code-row" style={{ marginBottom: 12 }}>
              <input
                className="code-input"
                placeholder="owner/repo (e.g. sahil0x01/prefill)"
                value={repoInput}
                onChange={(e) => setRepoInput(e.target.value)}
              />
              <input
                className="code-input"
                placeholder="Optional setup script (e.g. pnpm install)"
                value={repoSetupInput}
                onChange={(e) => setRepoSetupInput(e.target.value)}
              />
              <button
                type="button"
                className="code-btn primary"
                onClick={async () => {
                  if (!repoInput.includes("/")) return;
                  await codeApi.upsertRepo({
                    github_repo_id: Math.floor(Date.now() / 1000),
                    full_name: repoInput.trim(),
                    setup_script: repoSetupInput.trim() || undefined,
                  });
                  setRepoInput("");
                  setRepoSetupInput("");
                  await refreshSettings();
                }}
              >
                Add Repo
              </button>
            </div>
            {repos.map((r) => (
              <div key={r.id} className="code-row" style={{ justifyContent: "space-between", padding: "4px 0", fontSize: 13 }}>
                <span>{r.full_name} <span style={{ color: "#8b949e" }}>({r.default_branch})</span></span>
                {r.setup_script && <code className="code-inline">{r.setup_script}</code>}
              </div>
            ))}
          </section>

          <section className="code-section">
            <h3>Local Runners (`ruy runner`)</h3>
            <div className="code-row" style={{ marginBottom: 12 }}>
              <input
                className="code-input"
                placeholder="Runner name (e.g. macbook-pro)"
                value={newRunnerName}
                onChange={(e) => setNewRunnerName(e.target.value)}
              />
              <button
                type="button"
                className="code-btn primary"
                onClick={async () => {
                  if (!newRunnerName.trim()) return;
                  const res = await codeApi.createRunner(newRunnerName.trim());
                  setCreatedRunnerToken(res.token);
                  setNewRunnerName("");
                  await refreshSettings();
                }}
              >
                Create Runner Token
              </button>
            </div>
            {createdRunnerToken && (
              <div className="code-card tool" style={{ marginBottom: 12 }}>
                {`ruy runner --connect wss://${location.host}/code/api/ws/runner --token ${createdRunnerToken} --thread-id <THREAD_ID>`}
              </div>
            )}
            {runners.map((r) => (
              <div key={r.id} className="code-row" style={{ justifyContent: "space-between", padding: "6px 0" }}>
                <span>
                  {r.name} <span className={`code-pill ${r.status === "online" ? "running" : ""}`}>{r.status}</span>
                </span>
                <button
                  type="button"
                  className="code-btn danger"
                  onClick={async () => {
                    await codeApi.deleteRunner(r.id);
                    await refreshSettings();
                  }}
                >
                  Revoke
                </button>
              </div>
            ))}
          </section>

          {usage && (
            <section className="code-section">
              <h3>Usage & Credits</h3>
              <div className="code-row" style={{ gap: 24, fontSize: 13 }}>
                <span>Credits: ${(usage.balance_micros / 1_000_000).toFixed(2)}</span>
                <span>Input tokens: {usage.total_input_tok.toLocaleString()}</span>
                <span>Output tokens: {usage.total_output_tok.toLocaleString()}</span>
                <span>Sandbox time: {Math.round(usage.sandbox_active_s / 60)} min</span>
              </div>
            </section>
          )}
        </main>
      ) : (
        <>
          <main className="code-main">
            <header className="code-topbar">
              <div>
                <strong>{activeThread?.title ?? "Select or create a thread"}</strong>
                {activeThread && (
                  <span style={{ marginLeft: 8, fontSize: 12, color: "#8b949e" }}>
                    {activeThread.provider}/{activeThread.model} · {activeThread.sandbox_state}
                  </span>
                )}
              </div>
              {activeThread && (
                <div className="code-row">
                  {activeThread.runner_mode === "agent37" && (
                    <button type="button" className="code-btn" onClick={() => void handleWake()}>
                      Wake Sandbox
                    </button>
                  )}
                  <button type="button" className="code-btn" onClick={() => sendCmd({ kind: "rewind", steps: 1 })}>
                    Rewind
                  </button>
                  <button type="button" className="code-btn" onClick={() => sendCmd({ kind: "cancel" })}>
                    Stop
                  </button>
                  <button type="button" className="code-btn primary" onClick={() => void handleOpenPr()}>
                    {activeThread.pr_url ? "View PR" : "Open PR"}
                  </button>
                </div>
              )}
            </header>

            <div className="code-stream">
              {error && <div className="code-card approval">{error}</div>}
              {sentPrompts.map((p, i) => (
                <div key={`u-${i}`} className="code-card user">
                  <div style={{ fontSize: 11, color: "#8b949e", marginBottom: 4 }}>You</div>
                  {p}
                </div>
              ))}
              {timeline.map((item) =>
                item.kind === "tool" ? (
                  <details key={item.id} className="code-card tool" open={item.status === "running"}>
                    <summary className="code-tool-summary">
                      <span>⚡ {item.title}</span>
                      <span className={`code-pill ${item.status === "running" ? "running" : ""}`}>
                        {item.status}
                      </span>
                    </summary>
                    {item.body && <pre className="code-tool-body">{item.body}</pre>}
                  </details>
                ) : item.kind === "assistant" ? (
                  <div key={item.id} className="code-card">
                    <MarkdownView text={item.body} />
                  </div>
                ) : (
                  <div key={item.id} className="code-card approval">
                    <strong>{item.title}</strong>: {item.body}
                  </div>
                ),
              )}
              {liveThinking && (
                <details className="code-card tool">
                  <summary className="code-tool-summary">Thinking...</summary>
                  <pre className="code-tool-body">{liveThinking}</pre>
                </details>
              )}
              {liveText && (
                <div className="code-card">
                  <MarkdownView text={liveText} />
                </div>
              )}
              {approval && (
                <div className="code-card approval">
                  <strong>Approval Required ({approval.risk})</strong>
                  <div style={{ margin: "6px 0", fontFamily: "monospace" }}>
                    {approval.name}: {approval.preview}
                  </div>
                  <div className="code-row">
                    <button
                      type="button"
                      className="code-btn primary"
                      onClick={() => {
                        sendCmd({ kind: "approve", tool_use_id: approval.id });
                        setApproval(null);
                      }}
                    >
                      Allow Once
                    </button>
                    <button
                      type="button"
                      className="code-btn"
                      onClick={() => {
                        sendCmd({ kind: "approve_session", tool_use_id: approval.id });
                        setApproval(null);
                      }}
                    >
                      Allow Session
                    </button>
                    <button
                      type="button"
                      className="code-btn danger"
                      onClick={() => {
                        sendCmd({ kind: "deny", tool_use_id: approval.id, reason: "Denied by user" });
                        setApproval(null);
                      }}
                    >
                      Deny
                    </button>
                  </div>
                </div>
              )}
            </div>

            <form
              className="code-composer"
              onSubmit={(e) => {
                e.preventDefault();
                if (!prompt.trim()) return;
                sendPromptText(prompt);
                setPrompt("");
              }}
            >
              <input
                className="code-input"
                placeholder="Ask ruy to implement a feature, fix a bug, or run tests..."
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
              />
              <button type="submit" className="code-btn primary">Send</button>
            </form>
          </main>

          <section className="code-diff-pane">
            <div className="code-topbar">
              <div className="code-row">
                <button
                  type="button"
                  className={`code-file-chip${rightTab === "review" ? " is-active" : ""}`}
                  onClick={() => setRightTab("review")}
                >
                  Review
                </button>
                <button
                  type="button"
                  className={`code-file-chip${rightTab === "portal" ? " is-active" : ""}`}
                  onClick={() => setRightTab("portal")}
                >
                  Live Portal
                </button>
              </div>
            </div>
            {rightTab === "review" ? (
              <ReviewPanel
                diff={diff}
                onRefresh={() => void handleRefreshDiff()}
                onSendReview={(reviewPrompt) => sendPromptText(reviewPrompt)}
              />
            ) : activeId ? (
              <PortalPanel threadId={activeId} onVisualComment={(note) => sendPromptText(note)} />
            ) : (
              <div style={{ padding: 16, fontSize: 12, color: "#8b949e" }}>Select a thread to open its Portal.</div>
            )}
          </section>
        </>
      )}

      {showNewModal && (
        <div className="code-modal-backdrop" onClick={() => setShowNewModal(false)}>
          <div className="code-modal" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ margin: 0, fontSize: 15 }}>New Coding Thread</h3>
            <div className="code-row">
              <button
                type="button"
                className={`code-file-chip${newMode === "agent37" ? " is-active" : ""}`}
                onClick={() => setNewMode("agent37")}
              >
                Cloud Sandbox (Agent37)
              </button>
              <button
                type="button"
                className={`code-file-chip${newMode === "local" ? " is-active" : ""}`}
                onClick={() => setNewMode("local")}
              >
                Local Runner (`ruy runner`)
              </button>
            </div>
            {repos.length > 0 && (
              <select
                className="code-select"
                value={newRepoId}
                onChange={(e) => {
                  setNewRepoId(e.target.value);
                  if (e.target.value) setNewRepoSlug("");
                }}
              >
                <option value="">Select saved repo (or enter below)</option>
                {repos.map((r) => (
                  <option key={r.id} value={r.id}>{r.full_name} ({r.default_branch})</option>
                ))}
              </select>
            )}
            <div className="code-row">
              <input
                className="code-input"
                placeholder="GitHub repo (owner/repo, optional)"
                value={newRepoSlug}
                onChange={(e) => {
                  setNewRepoSlug(e.target.value);
                  if (e.target.value) setNewRepoId("");
                }}
              />
              <input
                className="code-input"
                style={{ maxWidth: 110 }}
                placeholder="main"
                value={newBranch}
                onChange={(e) => setNewBranch(e.target.value)}
              />
            </div>
            <div className="code-row">
              <select className="code-select" value={newProvider} onChange={(e) => setNewProvider(e.target.value)}>
                {["anthropic", "openai", "gemini", "openrouter", "deepseek", "xai", "opencode-go"].map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
              <input
                className="code-input"
                placeholder="Model name"
                value={newModel}
                onChange={(e) => setNewModel(e.target.value)}
              />
            </div>
            <input
              className="code-input"
              placeholder="Initial task prompt (optional)"
              value={newPrompt}
              onChange={(e) => setNewPrompt(e.target.value)}
            />
            <div className="code-row" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="code-btn" onClick={() => setShowNewModal(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="code-btn primary"
                disabled={creating}
                onClick={() => void handleCreateThread()}
              >
                {creating ? "Starting..." : "Start Thread"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
