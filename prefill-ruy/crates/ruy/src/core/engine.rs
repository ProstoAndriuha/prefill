use std::sync::{Arc, Mutex};
use std::time::Instant;

use futures::StreamExt;
use tokio::sync::mpsc;
use tokio::task::JoinHandle;

use crate::ai::{ChatRole, LlmProvider, Message, StreamEvent, TokenUsage, ToolCall, ToolCallAssembler};
use crate::core::budget::{AgentBudget, BudgetTracker, LoopDetector};
use crate::core::compaction::{
    compact_history, estimate_history_tokens, CompactionConfig, CompactionHook, CompactionSummary,
};
use crate::core::events::{AgentEvent, AgentState, UserCommand};
use crate::core::permissions::{
    classify_tool_call, PermissionDecision, PermissionPolicy, RiskLevel,
};
use crate::core::tool_executor::ToolExecutor;
use crate::extensions::HookRegistry;
use crate::session::{
    build_replay_steps, messages_from_branch, reconstruct_branch, rewind_target, SessionNodeKind,
    SessionStore,
};
use crate::telemetry::{TelemetryKind, TelemetrySink};

const CHANNEL_CAPACITY: usize = 256;
const CODING_AGENT_SYSTEM_PROMPT: &str = "\
You are ruy, a concise, accurate coding agent operating inside a local workspace sandbox. \
Make only the minimal code changes required to solve the task; do not edit changelogs, release notes, docs, or unrelated tests unless explicitly asked. \
Whenever you need to read or search multiple files or run independent checks, emit all independent tool calls together in a single turn. \
Use `write_file` for new or full-file writes and `edit_file` (with `edits[]` for multiple hunks) for surgical edits. \
Verify once concisely via `bash` after editing and stop as soon as tests pass.";

/// Handle returned to any frontend (TUI, CLI, or eval harness)
/// to drive the background agent loop.
pub struct AgentHandle {
    pub cmd_tx: mpsc::Sender<UserCommand>,
    pub event_rx: mpsc::Receiver<AgentEvent>,
    pub task: JoinHandle<()>,
}

/// Spawns the background agent loop on the Tokio runtime using the default permission policy.
pub fn spawn_agent(
    provider: Arc<dyn LlmProvider>,
    tools: Arc<dyn ToolExecutor>,
    budget: AgentBudget,
) -> AgentHandle {
    spawn_agent_with_policy(provider, tools, budget, PermissionPolicy::default())
}

/// Spawns the background agent loop on the Tokio runtime with an explicit permission policy.
pub fn spawn_agent_with_policy(
    provider: Arc<dyn LlmProvider>,
    tools: Arc<dyn ToolExecutor>,
    budget: AgentBudget,
    policy: PermissionPolicy,
) -> AgentHandle {
    spawn_agent_with_config(
        provider,
        tools,
        budget,
        policy,
        CompactionConfig::default(),
        None,
    )
}

/// Optional configuration for spawning the background agent loop.
#[derive(Default)]
pub struct AgentOptions {
    pub policy: PermissionPolicy,
    pub compaction_config: CompactionConfig,
    pub compaction_hook: Option<Arc<dyn CompactionHook>>,
    pub session_store: Option<Arc<SessionStore>>,
    pub skills_prompt: Option<String>,
    pub hooks: Option<Arc<HookRegistry>>,
    pub telemetry: Option<Arc<TelemetrySink>>,
}

/// Spawns the background agent loop on the Tokio runtime with explicit permission and compaction settings.
pub fn spawn_agent_with_config(
    provider: Arc<dyn LlmProvider>,
    tools: Arc<dyn ToolExecutor>,
    budget: AgentBudget,
    policy: PermissionPolicy,
    compaction_config: CompactionConfig,
    compaction_hook: Option<Arc<dyn CompactionHook>>,
) -> AgentHandle {
    spawn_agent_with_options(
        provider,
        tools,
        budget,
        AgentOptions {
            policy,
            compaction_config,
            compaction_hook,
            ..AgentOptions::default()
        },
    )
}

/// Spawns the background agent loop on the Tokio runtime with full options including session persistence.
pub fn spawn_agent_with_options(
    provider: Arc<dyn LlmProvider>,
    tools: Arc<dyn ToolExecutor>,
    budget: AgentBudget,
    options: AgentOptions,
) -> AgentHandle {
    let (cmd_tx, cmd_rx) = mpsc::channel(CHANNEL_CAPACITY);
    let (event_tx, event_rx) = mpsc::channel(CHANNEL_CAPACITY);

    let task = tokio::spawn(run_loop(
        provider,
        tools,
        budget,
        options,
        cmd_rx,
        event_tx,
    ));

    AgentHandle {
        cmd_tx,
        event_rx,
        task,
    }
}

struct SessionTracker {
    store: Option<Arc<SessionStore>>,
    active_session_id: Option<String>,
    active_leaf_id: Option<String>,
    cwd: String,
}

impl SessionTracker {
    fn new(store: Option<Arc<SessionStore>>) -> Self {
        let cwd = std::env::current_dir()
            .map(|p| p.display().to_string())
            .unwrap_or_else(|_| ".".into());
        Self {
            store,
            active_session_id: None,
            active_leaf_id: None,
            cwd,
        }
    }

    fn reset_active(&mut self) {
        self.active_session_id = None;
        self.active_leaf_id = None;
    }

    fn ensure_session(&mut self, model: &str) -> anyhow::Result<Option<String>> {
        let Some(store) = &self.store else {
            return Ok(None);
        };
        if let Some(id) = &self.active_session_id {
            return Ok(Some(id.clone()));
        }
        let (session_id, root) = store.create_session(model, &self.cwd)?;
        self.active_session_id = Some(session_id.clone());
        self.active_leaf_id = Some(root.id);
        Ok(Some(session_id))
    }

    async fn record_kind(
        &mut self,
        model: &str,
        kind: SessionNodeKind,
        event_tx: &mpsc::Sender<AgentEvent>,
    ) {
        let store = match &self.store {
            Some(s) => Arc::clone(s),
            None => return,
        };
        let session_id = match self.ensure_session(model) {
            Ok(Some(id)) => id,
            Ok(None) => return,
            Err(err) => {
                let _ = event_tx
                    .send(AgentEvent::Error(format!(
                        "Failed to create session: {err}"
                    )))
                    .await;
                return;
            }
        };
        match store.append_node(&session_id, self.active_leaf_id.clone(), kind) {
            Ok(node) => {
                self.active_leaf_id = Some(node.id);
            }
            Err(err) => {
                let _ = event_tx
                    .send(AgentEvent::Error(format!("Failed to persist node: {err}")))
                    .await;
            }
        }
    }

    async fn record_message(
        &mut self,
        model: &str,
        message: &Message,
        event_tx: &mpsc::Sender<AgentEvent>,
    ) {
        self.record_kind(
            model,
            SessionNodeKind::Message {
                message: message.clone(),
            },
            event_tx,
        )
        .await;
    }

    async fn record_compaction(
        &mut self,
        model: &str,
        summary: &CompactionSummary,
        event_tx: &mpsc::Sender<AgentEvent>,
    ) {
        self.record_kind(
            model,
            SessionNodeKind::Compaction {
                summary: summary.summary_text.clone(),
                before_messages: summary.before_messages,
                after_messages: summary.after_messages,
            },
            event_tx,
        )
        .await;
    }
}

fn build_system_prompt(has_tools: bool, skills_prompt: Option<&str>) -> Option<String> {
    let skills = skills_prompt.filter(|s| !s.trim().is_empty());
    match (has_tools, skills) {
        (true, Some(s)) => Some(format!("{CODING_AGENT_SYSTEM_PROMPT}\n\n{s}")),
        (true, None) => Some(CODING_AGENT_SYSTEM_PROMPT.to_string()),
        (false, Some(s)) => Some(s.to_string()),
        (false, None) => None,
    }
}

fn rebuild_history_with_system_prompt(
    system_prompt: Option<&str>,
    loaded_messages: &[Message],
) -> Vec<Message> {
    let mut history = Vec::with_capacity(loaded_messages.len() + 1);
    if let Some(prompt) = system_prompt {
        let already_has_prompt = loaded_messages
            .first()
            .is_some_and(|m| m.role == ChatRole::System && m.content.as_deref() == Some(prompt));
        if !already_has_prompt {
            history.push(Message::system(prompt));
        }
    }
    history.extend(loaded_messages.iter().cloned());
    history
}

fn extract_normalized_path(call: &ToolCall) -> Option<String> {
    use std::path::{Component, Path};

    let value: serde_json::Value = serde_json::from_str(&call.arguments).ok()?;
    let raw = value.get("path")?.as_str()?.trim();
    if raw.is_empty() {
        return None;
    }

    let is_abs = raw.starts_with('/');
    let mut parts: Vec<&str> = Vec::new();
    for comp in Path::new(raw).components() {
        match comp {
            Component::CurDir => {}
            Component::Normal(s) => {
                parts.push(s.to_str()?);
            }
            Component::ParentDir => {
                if let Some(last) = parts.last()
                    && *last != ".."
                {
                    parts.pop();
                } else if !is_abs {
                    parts.push("..");
                }
            }
            Component::RootDir | Component::Prefix(_) => {}
        }
    }

    if is_abs {
        Some(format!("/{}", parts.join("/")))
    } else if parts.is_empty() {
        Some(".".to_string())
    } else {
        Some(parts.join("/"))
    }
}

/// Returns `true` when a multi-call batch contains only read-only tools and file
/// writes (`write_file`, `edit_file`) with no conflicting write/write or read/write
/// paths, and no shell/unknown/MCP tools.
fn can_run_batch_concurrently(calls: &[ToolCall], _executor: &dyn ToolExecutor) -> bool {
    if calls.len() <= 1 {
        return false;
    }

    let mut write_paths = std::collections::HashSet::new();
    let mut read_paths = Vec::new();

    for call in calls {
        match classify_tool_call(call) {
            RiskLevel::ReadOnly => {
                if call.name == "read_file" {
                    read_paths.push(extract_normalized_path(call));
                }
            }
            RiskLevel::Write => {
                let Some(path) = extract_normalized_path(call) else {
                    return false;
                };
                if !write_paths.insert(path) {
                    return false;
                }
            }
            RiskLevel::Execute | RiskLevel::Dangerous => return false,
        }
    }

    if !write_paths.is_empty() {
        for read_path in read_paths {
            let Some(path) = read_path else {
                return false;
            };
            if write_paths.contains(&path) {
                return false;
            }
        }
    }

    true
}

async fn emit_context_usage(
    event_tx: &mpsc::Sender<AgentEvent>,
    history: &[Message],
    compaction_config: &CompactionConfig,
    provider: &Arc<dyn LlmProvider>,
) {
    let _ = event_tx
        .send(AgentEvent::ContextUsage {
            estimated_tokens: estimate_history_tokens(history),
            context_window: compaction_config.context_window(provider.model()),
        })
        .await;
}

async fn run_loop(
    mut provider: Arc<dyn LlmProvider>,
    tools: Arc<dyn ToolExecutor>,
    budget: AgentBudget,
    options: AgentOptions,
    mut cmd_rx: mpsc::Receiver<UserCommand>,
    event_tx: mpsc::Sender<AgentEvent>,
) {
    let AgentOptions {
        mut policy,
        compaction_config,
        compaction_hook,
        session_store,
        skills_prompt,
        hooks,
        telemetry,
    } = options;
    let compaction_hook: Option<Arc<dyn CompactionHook>> = match (compaction_hook, hooks.as_ref()) {
        (Some(explicit), _) => Some(explicit),
        (None, Some(registry)) if !registry.is_empty() => {
            Some(Arc::clone(registry) as Arc<dyn CompactionHook>)
        }
        (None, _) => None,
    };
    let has_tools = !tools.definitions().is_empty();
    let system_prompt = build_system_prompt(has_tools, skills_prompt.as_deref());
    let mut history: Vec<Message> = Vec::new();
    if let Some(ref prompt) = system_prompt {
        history.push(Message::system(prompt.clone()));
    }
    let async_cost_usd = Arc::new(Mutex::new(0.0_f64));
    let mut session = SessionTracker::new(session_store);

    emit_context_usage(&event_tx, &history, &compaction_config, &provider).await;

    while let Some(cmd) = cmd_rx.recv().await {
        match cmd {
            UserCommand::SubmitPrompt(prompt) => {
                let should_quit = run_turn(
                    &provider,
                    &tools,
                    budget,
                    &mut policy,
                    &compaction_config,
                    compaction_hook.as_ref(),
                    hooks.as_ref(),
                    telemetry.as_ref(),
                    &async_cost_usd,
                    &mut session,
                    &mut history,
                    prompt,
                    &mut cmd_rx,
                    &event_tx,
                )
                .await;
                if should_quit {
                    break;
                }
            }
            UserCommand::ClearHistory => {
                let system_msg = history
                    .first()
                    .filter(|m| m.role == ChatRole::System)
                    .cloned();
                history.clear();
                if let Some(sys) = system_msg {
                    history.push(sys);
                }
                if let Ok(mut guard) = async_cost_usd.lock() {
                    *guard = 0.0;
                }
                session.reset_active();
                let _ = event_tx.send(AgentEvent::HistoryCleared).await;
                emit_context_usage(&event_tx, &history, &compaction_config, &provider).await;
            }
            UserCommand::Compact => {
                match compact_history(
                    &provider,
                    &mut history,
                    compaction_config.keep_recent_messages,
                    compaction_hook.as_ref(),
                )
                .await
                {
                    Ok(Some(summary)) => {
                        if let Some(sink) = telemetry.as_ref() {
                            sink.record(TelemetryKind::Compaction {
                                before_tokens: summary.before_tokens,
                                after_tokens: summary.after_tokens,
                            });
                        }
                        session
                            .record_compaction(provider.model(), &summary, &event_tx)
                            .await;
                        let _ = event_tx
                            .send(AgentEvent::Compacted {
                                before_messages: summary.before_messages,
                                after_messages: summary.after_messages,
                                before_tokens: summary.before_tokens,
                                after_tokens: summary.after_tokens,
                            })
                            .await;
                        emit_context_usage(&event_tx, &history, &compaction_config, &provider)
                            .await;
                    }
                    Ok(None) => {
                        let _ = event_tx
                            .send(AgentEvent::Error(
                                "Not enough conversation history to compact yet.".into(),
                            ))
                            .await;
                    }
                    Err(err) => {
                        let message = format!("Compaction failed: {err}");
                        if let Some(sink) = telemetry.as_ref() {
                            sink.record(TelemetryKind::Error {
                                message: message.clone(),
                            });
                        }
                        let _ = event_tx.send(AgentEvent::Error(message)).await;
                    }
                }
            }
            UserCommand::ResumeSession { session_id } => {
                let Some(store) = &session.store else {
                    let _ = event_tx
                        .send(AgentEvent::Error(
                            "Session persistence is not enabled.".into(),
                        ))
                        .await;
                    continue;
                };
                match store.load_nodes(&session_id) {
                    Ok(nodes) if nodes.is_empty() => {
                        let _ = event_tx
                            .send(AgentEvent::Error(format!(
                                "Session '{session_id}' contains no nodes."
                            )))
                            .await;
                    }
                    Ok(nodes) => {
                        let node_count = nodes.len();
                        let branch = reconstruct_branch(&nodes, None);
                        let loaded_messages = messages_from_branch(&branch);
                        history = rebuild_history_with_system_prompt(
                            system_prompt.as_deref(),
                            &loaded_messages,
                        );
                        session.active_session_id = Some(session_id.clone());
                        session.active_leaf_id = branch.last().map(|n| n.id.clone());
                        if let Ok(mut guard) = async_cost_usd.lock() {
                            *guard = 0.0;
                        }
                        let _ = event_tx
                            .send(AgentEvent::SessionLoaded {
                                session_id,
                                messages: loaded_messages,
                                node_count,
                            })
                            .await;
                        emit_context_usage(&event_tx, &history, &compaction_config, &provider)
                            .await;
                    }
                    Err(err) => {
                        let _ = event_tx
                            .send(AgentEvent::Error(format!(
                                "Failed to load session '{session_id}': {err}"
                            )))
                            .await;
                    }
                }
            }
            UserCommand::Rewind { steps_back } => {
                let (Some(store), Some(session_id)) =
                    (&session.store, session.active_session_id.clone())
                else {
                    let _ = event_tx
                        .send(AgentEvent::Error("No active session to rewind.".into()))
                        .await;
                    continue;
                };
                match store.load_nodes(&session_id) {
                    Ok(nodes) => {
                        let node_count = nodes.len();
                        let branch =
                            reconstruct_branch(&nodes, session.active_leaf_id.as_deref());
                        let Some(target_id) = rewind_target(&branch, steps_back) else {
                            let _ = event_tx
                                .send(AgentEvent::Error("Nothing to rewind.".into()))
                                .await;
                            continue;
                        };
                        let rewound_branch = reconstruct_branch(&nodes, Some(&target_id));
                        let loaded_messages = messages_from_branch(&rewound_branch);
                        history = rebuild_history_with_system_prompt(
                            system_prompt.as_deref(),
                            &loaded_messages,
                        );
                        session.active_leaf_id = Some(target_id);
                        let _ = event_tx
                            .send(AgentEvent::SessionLoaded {
                                session_id,
                                messages: loaded_messages,
                                node_count,
                            })
                            .await;
                        emit_context_usage(&event_tx, &history, &compaction_config, &provider)
                            .await;
                    }
                    Err(err) => {
                        let _ = event_tx
                            .send(AgentEvent::Error(format!(
                                "Failed to rewind session: {err}"
                            )))
                            .await;
                    }
                }
            }
            UserCommand::Replay => {
                let (Some(store), Some(session_id)) =
                    (&session.store, session.active_session_id.clone())
                else {
                    let _ = event_tx
                        .send(AgentEvent::Error("No active session to replay.".into()))
                        .await;
                    continue;
                };
                match store.load_nodes(&session_id) {
                    Ok(nodes) => {
                        let branch =
                            reconstruct_branch(&nodes, session.active_leaf_id.as_deref());
                        let steps = build_replay_steps(&branch);
                        let _ = event_tx
                            .send(AgentEvent::ReplayTrace { session_id, steps })
                            .await;
                    }
                    Err(err) => {
                        let _ = event_tx
                            .send(AgentEvent::Error(format!(
                                "Failed to load replay trace: {err}"
                            )))
                            .await;
                    }
                }
            }
            UserCommand::SetProvider(new_provider) => {
                let model = new_provider.model().to_string();
                let is_mock = new_provider.is_mock();
                let provider_kind = new_provider.provider_kind();
                let reasoning_effort = new_provider.reasoning_effort();
                provider = new_provider;
                let _ = event_tx
                    .send(AgentEvent::ProviderChanged {
                        model,
                        is_mock,
                        provider_kind,
                        reasoning_effort,
                    })
                    .await;
                emit_context_usage(&event_tx, &history, &compaction_config, &provider).await;
            }
            UserCommand::ApprovalResponse { .. } | UserCommand::Cancel => {
                // Nothing awaiting approval or running right now; safe to ignore.
            }
            UserCommand::Quit => {
                break;
            }
        }
    }
}

fn drain_async_cost(async_cost_usd: &Arc<Mutex<f64>>, tracker: &mut BudgetTracker) -> Option<String> {
    let delta = {
        let mut guard = async_cost_usd.lock().unwrap_or_else(|e| e.into_inner());
        let d = *guard;
        *guard = 0.0;
        d
    };
    if delta > 0.0 {
        tracker.record_cost(delta).err()
    } else {
        None
    }
}

#[allow(clippy::too_many_arguments)]
/// Runs a multi-step agent turn (streaming LLM -> optional tool calls -> next LLM step)
/// while racing `Cancel` / `Quit` commands. Returns `true` if the outer loop should exit.
async fn run_turn(
    provider: &Arc<dyn LlmProvider>,
    tools: &Arc<dyn ToolExecutor>,
    budget: AgentBudget,
    policy: &mut PermissionPolicy,
    compaction_config: &CompactionConfig,
    compaction_hook: Option<&Arc<dyn CompactionHook>>,
    hooks: Option<&Arc<HookRegistry>>,
    telemetry: Option<&Arc<TelemetrySink>>,
    async_cost_usd: &Arc<Mutex<f64>>,
    session: &mut SessionTracker,
    history: &mut Vec<Message>,
    prompt: String,
    cmd_rx: &mut mpsc::Receiver<UserCommand>,
    event_tx: &mpsc::Sender<AgentEvent>,
) -> bool {
    if event_tx.send(AgentEvent::TurnStarted).await.is_err() {
        return true;
    }

    let mut turn_start_len = history.len();
    let user_msg = Message::user(prompt);
    session
        .record_message(provider.model(), &user_msg, event_tx)
        .await;
    history.push(user_msg);

    let mut tracker = BudgetTracker::new(budget);
    // Clear any leftover async cost deltas from previous turns so this run's
    // budget reflects costs accrued during this run.
    if let Ok(mut guard) = async_cost_usd.lock() {
        *guard = 0.0;
    }
    let mut loop_detector = LoopDetector::default();
    let tool_defs = tools.definitions();

    loop {
        if let Some(reason) = drain_async_cost(async_cost_usd, &mut tracker) {
            let _ = event_tx.send(AgentEvent::BudgetExceeded(reason)).await;
            emit_context_usage(event_tx, history, compaction_config, provider).await;
            let _ = event_tx
                .send(AgentEvent::StateChanged(AgentState::Idle))
                .await;
            let _ = event_tx.send(AgentEvent::TurnFinished).await;
            return false;
        }

        if let Err(reason) = tracker.check_turn() {
            let _ = event_tx.send(AgentEvent::BudgetExceeded(reason)).await;
            emit_context_usage(event_tx, history, compaction_config, provider).await;
            let _ = event_tx
                .send(AgentEvent::StateChanged(AgentState::Idle))
                .await;
            let _ = event_tx.send(AgentEvent::TurnFinished).await;
            return false;
        }

        let context_window = compaction_config.context_window(provider.model());
        let estimated_tokens = estimate_history_tokens(history);
        if context_window > 0
            && (estimated_tokens as f64 / context_window as f64)
                >= compaction_config.auto_compact_threshold
            && let Ok(Some(summary)) = compact_history(
                provider,
                history,
                compaction_config.keep_recent_messages,
                compaction_hook,
            )
            .await
        {
            let removed = summary.before_messages.saturating_sub(summary.after_messages);
            turn_start_len = turn_start_len.saturating_sub(removed);
            if let Some(sink) = telemetry {
                sink.record(TelemetryKind::Compaction {
                    before_tokens: summary.before_tokens,
                    after_tokens: summary.after_tokens,
                });
            }
            session
                .record_compaction(provider.model(), &summary, event_tx)
                .await;
            let _ = event_tx
                .send(AgentEvent::Compacted {
                    before_messages: summary.before_messages,
                    after_messages: summary.after_messages,
                    before_tokens: summary.before_tokens,
                    after_tokens: summary.after_tokens,
                })
                .await;
            emit_context_usage(event_tx, history, compaction_config, provider).await;
        }

        if event_tx
            .send(AgentEvent::StateChanged(AgentState::Streaming))
            .await
            .is_err()
        {
            return true;
        }

        let started = Instant::now();
        let stream_fut = provider.stream_chat(history.clone(), &tool_defs);
        tokio::pin!(stream_fut);

        let mut stream = loop {
            tokio::select! {
                biased;

                maybe_cmd = cmd_rx.recv() => {
                    match maybe_cmd {
                        Some(UserCommand::Cancel) => {
                            history.truncate(turn_start_len);
                            emit_context_usage(event_tx, history, compaction_config, provider)
                                .await;
                            let _ = event_tx.send(AgentEvent::Cancelled).await;
                            let _ = event_tx
                                .send(AgentEvent::StateChanged(AgentState::Cancelled))
                                .await;
                            return false;
                        }
                        Some(UserCommand::Quit) | None => {
                            history.truncate(turn_start_len);
                            return true;
                        }
                        Some(UserCommand::SubmitPrompt(_))
                        | Some(UserCommand::ClearHistory)
                        | Some(UserCommand::Compact)
                        | Some(UserCommand::ResumeSession { .. })
                        | Some(UserCommand::Rewind { .. })
                        | Some(UserCommand::Replay)
                        | Some(UserCommand::SetProvider(_)) => {
                            let _ = event_tx
                                .send(AgentEvent::Error("Agent is busy; cancel first.".into()))
                                .await;
                        }
                        Some(UserCommand::ApprovalResponse { .. }) => {}
                    }
                }

                result = &mut stream_fut => {
                    match result {
                        Ok(s) => break s,
                        Err(err) => {
                            let message = err.to_string();
                            if let Some(sink) = telemetry {
                                sink.record(TelemetryKind::Error {
                                    message: message.clone(),
                                });
                            }
                            history.truncate(turn_start_len);
                            emit_context_usage(event_tx, history, compaction_config, provider)
                                .await;
                            let _ = event_tx.send(AgentEvent::Error(message)).await;
                            let _ = event_tx
                                .send(AgentEvent::StateChanged(AgentState::Error))
                                .await;
                            return false;
                        }
                    }
                }
            }
        };

        let mut assistant_reply = String::new();
        let mut assistant_reasoning = String::new();
        let mut assembler = ToolCallAssembler::new();
        let mut ttft_ms: Option<u64> = None;
        let mut generation_id: Option<String> = None;
        let mut usage: Option<TokenUsage> = None;

        loop {
            tokio::select! {
                biased;

                maybe_cmd = cmd_rx.recv() => {
                    match maybe_cmd {
                        Some(UserCommand::Cancel) => {
                            drop(stream);
                            history.truncate(turn_start_len);
                            emit_context_usage(event_tx, history, compaction_config, provider)
                                .await;
                            let _ = event_tx.send(AgentEvent::Cancelled).await;
                            let _ = event_tx
                                .send(AgentEvent::StateChanged(AgentState::Cancelled))
                                .await;
                            return false;
                        }
                        Some(UserCommand::Quit) | None => {
                            drop(stream);
                            return true;
                        }
                        Some(UserCommand::SubmitPrompt(_))
                        | Some(UserCommand::ClearHistory)
                        | Some(UserCommand::Compact)
                        | Some(UserCommand::ResumeSession { .. })
                        | Some(UserCommand::Rewind { .. })
                        | Some(UserCommand::Replay)
                        | Some(UserCommand::SetProvider(_)) => {
                            let _ = event_tx
                                .send(AgentEvent::Error("Agent is busy; cancel first.".into()))
                                .await;
                        }
                        Some(UserCommand::ApprovalResponse { .. }) => {}
                    }
                }

                maybe_item = stream.next() => {
                    match maybe_item {
                        Some(Ok(StreamEvent::GenerationId(id))) => {
                            if generation_id.is_none() {
                                generation_id = Some(id);
                            }
                        }
                        Some(Ok(StreamEvent::ReasoningDelta(chunk))) => {
                            if ttft_ms.is_none() && !chunk.is_empty() {
                                ttft_ms = Some(started.elapsed().as_millis() as u64);
                            }
                            assistant_reasoning.push_str(&chunk);
                            if event_tx
                                .send(AgentEvent::ReasoningDelta(chunk))
                                .await
                                .is_err()
                            {
                                return true;
                            }
                        }
                        Some(Ok(StreamEvent::TextDelta(chunk))) => {
                            if ttft_ms.is_none() && !chunk.is_empty() {
                                ttft_ms = Some(started.elapsed().as_millis() as u64);
                            }
                            assistant_reply.push_str(&chunk);
                            if event_tx.send(AgentEvent::TextDelta(chunk)).await.is_err() {
                                return true;
                            }
                        }
                        Some(Ok(StreamEvent::ToolCallDelta(delta))) => {
                            assembler.push_delta(delta);
                        }
                        Some(Ok(StreamEvent::FinishReason(_))) => {}
                        Some(Ok(StreamEvent::Usage(u))) => {
                            usage = Some(u);
                        }
                        Some(Ok(StreamEvent::Done)) | None => {
                            break;
                        }
                        Some(Err(err)) => {
                            drop(stream);
                            let message = err.to_string();
                            if let Some(sink) = telemetry {
                                sink.record(TelemetryKind::Error {
                                    message: message.clone(),
                                });
                            }
                            history.truncate(turn_start_len);
                            emit_context_usage(event_tx, history, compaction_config, provider)
                                .await;
                            let _ = event_tx.send(AgentEvent::Error(message)).await;
                            let _ = event_tx
                                .send(AgentEvent::StateChanged(AgentState::Error))
                                .await;
                            return false;
                        }
                    }
                }
            }
        }

        drop(stream);

        let step_duration_ms = started.elapsed().as_millis() as u64;
        if let Some(sink) = telemetry {
            sink.record(TelemetryKind::TurnCompleted {
                model: provider.model().to_string(),
                ttft_ms,
                duration_ms: step_duration_ms,
                prompt_tokens: usage.map(|u| u.prompt_tokens),
                completion_tokens: usage.map(|u| u.completion_tokens),
                cost_usd: None,
            });
        }

        let usage_exceeded = usage
            .and_then(|u| tracker.record_usage(u.prompt_tokens, u.completion_tokens).err());

        let _ = event_tx
            .send(AgentEvent::TurnMetrics {
                ttft_ms,
                prompt_tokens: usage.map(|u| u.prompt_tokens),
                completion_tokens: usage.map(|u| u.completion_tokens),
                cached_tokens: usage.map(|u| u.cached_tokens),
            })
            .await;

        if let Some(gen_id) = generation_id {
            let provider = Arc::clone(provider);
            let event_tx = event_tx.clone();
            let async_cost_usd = Arc::clone(async_cost_usd);
            tokio::spawn(async move {
                if let Ok(Some(stats)) = provider.fetch_generation_stats(&gen_id).await {
                    if let Some(cost) = stats.total_cost
                        && let Ok(mut guard) = async_cost_usd.lock()
                    {
                        *guard += cost;
                    }
                    let _ = event_tx
                        .send(AgentEvent::CostUpdated {
                            cost_usd: stats.total_cost,
                            prompt_tokens: stats.prompt_tokens,
                            completion_tokens: stats.completion_tokens,
                        })
                        .await;
                }
            });
        }

        if assembler.is_empty() {
            if !assistant_reply.is_empty() {
                let reasoning = (!assistant_reasoning.is_empty()).then_some(assistant_reasoning);
                let msg = Message::assistant(assistant_reply).with_reasoning_content(reasoning);
                session
                    .record_message(provider.model(), &msg, event_tx)
                    .await;
                history.push(msg);
            }
            if let Some(reason) = usage_exceeded {
                let _ = event_tx.send(AgentEvent::BudgetExceeded(reason)).await;
            }
            emit_context_usage(event_tx, history, compaction_config, provider).await;
            let _ = event_tx
                .send(AgentEvent::StateChanged(AgentState::Idle))
                .await;
            let _ = event_tx.send(AgentEvent::TurnFinished).await;
            return false;
        }

        let tool_calls = match assembler.finish() {
            Ok(calls) => calls,
            Err(err) => {
                let message = err.to_string();
                if let Some(sink) = telemetry {
                    sink.record(TelemetryKind::Error {
                        message: message.clone(),
                    });
                }
                history.truncate(turn_start_len);
                emit_context_usage(event_tx, history, compaction_config, provider).await;
                let _ = event_tx.send(AgentEvent::Error(message)).await;
                let _ = event_tx
                    .send(AgentEvent::StateChanged(AgentState::Error))
                    .await;
                return false;
            }
        };

        if let Some(reason) = usage_exceeded {
            let _ = event_tx.send(AgentEvent::BudgetExceeded(reason)).await;
            emit_context_usage(event_tx, history, compaction_config, provider).await;
            let _ = event_tx
                .send(AgentEvent::StateChanged(AgentState::Idle))
                .await;
            let _ = event_tx.send(AgentEvent::TurnFinished).await;
            return false;
        }

        for call in &tool_calls {
            if let Err(reason) = loop_detector.check_and_record(call) {
                let _ = event_tx.send(AgentEvent::LoopDetected(reason)).await;
                emit_context_usage(event_tx, history, compaction_config, provider).await;
                let _ = event_tx
                    .send(AgentEvent::StateChanged(AgentState::Idle))
                    .await;
                let _ = event_tx.send(AgentEvent::TurnFinished).await;
                return false;
            }
        }

        let content = if assistant_reply.is_empty() {
            None
        } else {
            Some(assistant_reply)
        };
        let reasoning = (!assistant_reasoning.is_empty()).then_some(assistant_reasoning);
        let assistant_msg = Message::assistant_with_tool_calls(content, tool_calls.clone())
            .with_reasoning_content(reasoning);
        session
            .record_message(provider.model(), &assistant_msg, event_tx)
            .await;
        history.push(assistant_msg);

        let run_parallel = can_run_batch_concurrently(&tool_calls, tools.as_ref())
            && tool_calls.iter().all(|c| !policy.needs_approval(c));

        if run_parallel {
            let mut calls = tool_calls;
            for call in &calls {
                if event_tx
                    .send(AgentEvent::ToolCallStarted {
                        id: call.id.clone(),
                        name: call.name.clone(),
                        arguments: call.arguments.clone(),
                    })
                    .await
                    .is_err()
                {
                    return true;
                }
            }

            if event_tx
                .send(AgentEvent::StateChanged(AgentState::ExecutingTools))
                .await
                .is_err()
            {
                return true;
            }

            let mut results: Vec<Option<(crate::core::tool_executor::ToolOutput, u64, bool)>> =
                vec![None; calls.len()];
            let mut join_set = tokio::task::JoinSet::new();

            for (idx, call) in calls.iter_mut().enumerate() {
                if let Some(hook_registry) = hooks
                    && let Err(reason) = hook_registry.run_before_tool(call).await
                {
                    results[idx] = Some((
                        crate::core::tool_executor::ToolOutput {
                            content: format!("Blocked by hook: {reason}"),
                            is_error: true,
                        },
                        0,
                        true,
                    ));
                    continue;
                }

                let tools = Arc::clone(tools);
                let call_clone = call.clone();
                join_set.spawn(async move {
                    let started = Instant::now();
                    let output = tools.execute_streaming(&call_clone, None).await;
                    let duration_ms = started.elapsed().as_millis() as u64;
                    (idx, output, duration_ms)
                });
            }

            while !join_set.is_empty() {
                tokio::select! {
                    biased;

                    maybe_cmd = cmd_rx.recv() => {
                        match maybe_cmd {
                            Some(UserCommand::Cancel) => {
                                join_set.abort_all();
                                history.truncate(turn_start_len);
                                emit_context_usage(event_tx, history, compaction_config, provider)
                                    .await;
                                let _ = event_tx.send(AgentEvent::Cancelled).await;
                                let _ = event_tx
                                    .send(AgentEvent::StateChanged(AgentState::Cancelled))
                                    .await;
                                return false;
                            }
                            Some(UserCommand::Quit) | None => {
                                join_set.abort_all();
                                return true;
                            }
                            Some(UserCommand::SubmitPrompt(_))
                            | Some(UserCommand::ClearHistory)
                            | Some(UserCommand::Compact)
                            | Some(UserCommand::ResumeSession { .. })
                            | Some(UserCommand::Rewind { .. })
                            | Some(UserCommand::Replay)
                            | Some(UserCommand::SetProvider(_)) => {
                                let _ = event_tx
                                    .send(AgentEvent::Error("Agent is busy; cancel first.".into()))
                                    .await;
                            }
                            Some(UserCommand::ApprovalResponse { .. }) => {}
                        }
                    }

                    joined = join_set.join_next() => {
                        if let Some(Ok((idx, output, duration_ms))) = joined {
                            results[idx] = Some((output, duration_ms, false));
                        } else if let Some(Err(join_err)) = joined {
                            // Task panicked or was cancelled unexpectedly; record as tool error
                            // without dropping the remaining batch results.
                            if let Some(slot) = results.iter_mut().find(|r| r.is_none()) {
                                *slot = Some((
                                    crate::core::tool_executor::ToolOutput {
                                        content: format!("Tool execution failed: {join_err}"),
                                        is_error: true,
                                    },
                                    0,
                                    true,
                                ));
                            }
                        }
                    }
                }
            }

            for (idx, call) in calls.into_iter().enumerate() {
                let (mut output, duration_ms, hook_blocked) = results[idx].take().unwrap_or((
                    crate::core::tool_executor::ToolOutput {
                        content: "Tool execution did not produce output.".into(),
                        is_error: true,
                    },
                    0,
                    true,
                ));

                if !hook_blocked
                    && let Some(hook_registry) = hooks
                {
                    hook_registry.run_after_tool(&call, &mut output).await;
                }

                if let Some(sink) = telemetry {
                    sink.record(TelemetryKind::ToolExecuted {
                        name: call.name.clone(),
                        duration_ms,
                        is_error: output.is_error,
                    });
                }

                if event_tx
                    .send(AgentEvent::ToolCallFinished {
                        id: call.id.clone(),
                        name: call.name.clone(),
                        output: output.content.clone(),
                        is_error: output.is_error,
                    })
                    .await
                    .is_err()
                {
                    return true;
                }

                let tool_msg = Message::tool_result(call.id, call.name, output.content);
                session
                    .record_message(provider.model(), &tool_msg, event_tx)
                    .await;
                history.push(tool_msg);
            }

            continue;
        }

        let mut in_executing_state = false;

        for mut call in tool_calls {
            if event_tx
                .send(AgentEvent::ToolCallStarted {
                    id: call.id.clone(),
                    name: call.name.clone(),
                    arguments: call.arguments.clone(),
                })
                .await
                .is_err()
            {
                return true;
            }

            if policy.needs_approval(&call) {
                let risk = classify_tool_call(&call);
                in_executing_state = false;
                if event_tx
                    .send(AgentEvent::StateChanged(AgentState::AwaitingApproval))
                    .await
                    .is_err()
                    || event_tx
                        .send(AgentEvent::ApprovalRequested {
                            id: call.id.clone(),
                            tool_name: call.name.clone(),
                            arguments: call.arguments.clone(),
                            risk,
                        })
                        .await
                        .is_err()
                {
                    return true;
                }

                let decision = loop {
                    match cmd_rx.recv().await {
                        Some(UserCommand::ApprovalResponse { id, decision }) if id == call.id => {
                            break decision;
                        }
                        Some(UserCommand::Cancel) => {
                            history.truncate(turn_start_len);
                            emit_context_usage(event_tx, history, compaction_config, provider)
                                .await;
                            let _ = event_tx
                                .send(AgentEvent::StateChanged(AgentState::Cancelled))
                                .await;
                            let _ = event_tx.send(AgentEvent::Cancelled).await;
                            return false;
                        }
                        Some(UserCommand::Quit) | None => {
                            return true;
                        }
                        Some(UserCommand::SubmitPrompt(_))
                        | Some(UserCommand::ClearHistory)
                        | Some(UserCommand::Compact)
                        | Some(UserCommand::ResumeSession { .. })
                        | Some(UserCommand::Rewind { .. })
                        | Some(UserCommand::Replay)
                        | Some(UserCommand::SetProvider(_)) => {
                            let _ = event_tx
                                .send(AgentEvent::Error("Agent is busy; cancel first.".into()))
                                .await;
                        }
                        Some(UserCommand::ApprovalResponse { .. }) => {}
                    }
                };

                policy.record_decision(&call, decision);
                if decision == PermissionDecision::Deny {
                    if let Some(sink) = telemetry {
                        sink.record(TelemetryKind::ToolExecuted {
                            name: call.name.clone(),
                            duration_ms: 0,
                            is_error: true,
                        });
                    }
                    if event_tx
                        .send(AgentEvent::ToolCallFinished {
                            id: call.id.clone(),
                            name: call.name.clone(),
                            output: "Denied by user.".into(),
                            is_error: true,
                        })
                        .await
                        .is_err()
                    {
                        return true;
                    }
                    let tool_msg = Message::tool_result(
                        call.id,
                        call.name,
                        "Tool execution denied by user.".into(),
                    );
                    session
                        .record_message(provider.model(), &tool_msg, event_tx)
                        .await;
                    history.push(tool_msg);
                    continue;
                }
            }

            if !in_executing_state {
                if event_tx
                    .send(AgentEvent::StateChanged(AgentState::ExecutingTools))
                    .await
                    .is_err()
                {
                    return true;
                }
                in_executing_state = true;
            }

            if let Some(hook_registry) = hooks
                && let Err(reason) = hook_registry.run_before_tool(&mut call).await
            {
                let blocked_output = format!("Blocked by hook: {reason}");
                if let Some(sink) = telemetry {
                    sink.record(TelemetryKind::ToolExecuted {
                        name: call.name.clone(),
                        duration_ms: 0,
                        is_error: true,
                    });
                }
                if event_tx
                    .send(AgentEvent::ToolCallFinished {
                        id: call.id.clone(),
                        name: call.name.clone(),
                        output: blocked_output.clone(),
                        is_error: true,
                    })
                    .await
                    .is_err()
                {
                    return true;
                }
                let tool_msg = Message::tool_result(call.id, call.name, blocked_output);
                session
                    .record_message(provider.model(), &tool_msg, event_tx)
                    .await;
                history.push(tool_msg);
                continue;
            }

            let tool_started = Instant::now();
            let (out_tx, mut out_rx) = mpsc::unbounded_channel::<String>();
            let mut out_open = true;
            let mut output = {
                let exec_fut = tools.execute_streaming(&call, Some(out_tx));
                tokio::pin!(exec_fut);

                loop {
                    tokio::select! {
                        biased;

                        maybe_cmd = cmd_rx.recv() => {
                            match maybe_cmd {
                                Some(UserCommand::Cancel) => {
                                    history.truncate(turn_start_len);
                                    emit_context_usage(
                                        event_tx,
                                        history,
                                        compaction_config,
                                        provider,
                                    )
                                    .await;
                                    let _ = event_tx.send(AgentEvent::Cancelled).await;
                                    let _ = event_tx
                                        .send(AgentEvent::StateChanged(AgentState::Cancelled))
                                        .await;
                                    return false;
                                }
                                Some(UserCommand::Quit) | None => {
                                    return true;
                                }
                                Some(UserCommand::SubmitPrompt(_))
                                | Some(UserCommand::ClearHistory)
                                | Some(UserCommand::Compact)
                                | Some(UserCommand::ResumeSession { .. })
                                | Some(UserCommand::Rewind { .. })
                                | Some(UserCommand::Replay)
                                | Some(UserCommand::SetProvider(_)) => {
                                    let _ = event_tx
                                        .send(AgentEvent::Error("Agent is busy; cancel first.".into()))
                                        .await;
                                }
                                Some(UserCommand::ApprovalResponse { .. }) => {}
                            }
                        }

                        maybe_chunk = out_rx.recv(), if out_open => {
                            match maybe_chunk {
                                Some(chunk) => {
                                    let _ = event_tx
                                        .send(AgentEvent::ToolOutputDelta {
                                            id: call.id.clone(),
                                            chunk,
                                        })
                                        .await;
                                }
                                None => {
                                    out_open = false;
                                }
                            }
                        }

                        result = &mut exec_fut => break result,
                    }
                }
            };
            while let Ok(chunk) = out_rx.try_recv() {
                let _ = event_tx
                    .send(AgentEvent::ToolOutputDelta {
                        id: call.id.clone(),
                        chunk,
                    })
                    .await;
            }

            if let Some(hook_registry) = hooks {
                hook_registry.run_after_tool(&call, &mut output).await;
            }

            if let Some(sink) = telemetry {
                sink.record(TelemetryKind::ToolExecuted {
                    name: call.name.clone(),
                    duration_ms: tool_started.elapsed().as_millis() as u64,
                    is_error: output.is_error,
                });
            }

            if event_tx
                .send(AgentEvent::ToolCallFinished {
                    id: call.id.clone(),
                    name: call.name.clone(),
                    output: output.content.clone(),
                    is_error: output.is_error,
                })
                .await
                .is_err()
            {
                return true;
            }

            let tool_msg = Message::tool_result(call.id, call.name, output.content);
            session
                .record_message(provider.model(), &tool_msg, event_tx)
                .await;
            history.push(tool_msg);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::{FinishReason, MockProvider, ToolCallDelta, ToolDefinition};
    use crate::core::permissions::RiskLevel;
    use crate::core::tool_executor::{NoopToolExecutor, ToolOutput};
    use async_trait::async_trait;
    use futures::stream;
    use std::collections::VecDeque;

    struct ScriptedProvider {
        model: String,
        steps: Mutex<VecDeque<Vec<StreamEvent>>>,
        recorded_messages: Arc<Mutex<Vec<Vec<Message>>>>,
    }

    impl ScriptedProvider {
        fn new(model: &str, steps: Vec<Vec<StreamEvent>>) -> Self {
            Self {
                model: model.to_string(),
                steps: Mutex::new(steps.into()),
                recorded_messages: Arc::new(Mutex::new(Vec::new())),
            }
        }
    }

    #[async_trait]
    impl LlmProvider for ScriptedProvider {
        fn model(&self) -> &str {
            &self.model
        }

        async fn stream_chat(
            &self,
            messages: Vec<Message>,
            _tools: &[ToolDefinition],
        ) -> anyhow::Result<crate::ai::EventStream> {
            self.recorded_messages.lock().unwrap().push(messages);
            let events = self
                .steps
                .lock()
                .unwrap()
                .pop_front()
                .expect("unexpected extra LLM call");
            Ok(Box::pin(stream::iter(events.into_iter().map(Ok))))
        }
    }

    struct EchoToolExecutor {
        calls: Mutex<Vec<ToolCall>>,
    }

    impl EchoToolExecutor {
        fn new() -> Self {
            Self {
                calls: Mutex::new(Vec::new()),
            }
        }
    }

    #[async_trait]
    impl ToolExecutor for EchoToolExecutor {
        fn definitions(&self) -> Vec<ToolDefinition> {
            vec![ToolDefinition {
                name: "echo".into(),
                description: "Echo input text".into(),
                parameters: serde_json::json!({
                    "type": "object",
                    "properties": { "text": { "type": "string" } },
                    "required": ["text"]
                }),
            }]
        }

        async fn execute(&self, call: &ToolCall) -> ToolOutput {
            self.calls.lock().unwrap().push(call.clone());
            ToolOutput {
                content: format!("echoed: {}", call.arguments),
                is_error: false,
            }
        }
    }

    #[tokio::test]
    async fn mock_turn_streams_and_finishes() {
        let provider = Arc::new(MockProvider::default());
        let mut handle = spawn_agent(provider, Arc::new(NoopToolExecutor), AgentBudget::default());
        assert!(matches!(
            handle.event_rx.recv().await,
            Some(AgentEvent::ContextUsage {
                estimated_tokens: 0,
                context_window: 128_000,
            })
        ));
        handle
            .cmd_tx
            .send(UserCommand::SubmitPrompt("hi".into()))
            .await
            .unwrap();

        assert_eq!(handle.event_rx.recv().await, Some(AgentEvent::TurnStarted));

        let mut text = String::new();
        let mut saw_metrics = false;
        let mut saw_context_usage = false;
        let mut states = Vec::new();
        while let Some(event) = handle.event_rx.recv().await {
            match event {
                AgentEvent::StateChanged(state) => states.push(state),
                AgentEvent::TextDelta(chunk) => text.push_str(&chunk),
                AgentEvent::TurnMetrics {
                    ttft_ms,
                    prompt_tokens,
                    completion_tokens,
                    ..
                } => {
                    assert!(ttft_ms.is_some());
                    assert_eq!(prompt_tokens, Some(1));
                    assert_eq!(completion_tokens, Some(6));
                    saw_metrics = true;
                }
                AgentEvent::ContextUsage {
                    estimated_tokens,
                    context_window,
                } => {
                    assert!(estimated_tokens > 0);
                    assert_eq!(context_window, 128_000);
                    saw_context_usage = true;
                }
                AgentEvent::TurnFinished => break,
                other => panic!("unexpected event: {other:?}"),
            }
        }

        assert!(saw_metrics);
        assert!(saw_context_usage);
        assert_eq!(states, vec![AgentState::Streaming, AgentState::Idle]);
        assert_eq!(text, "Mock ruy streaming response to: hi");
        let _ = handle.cmd_tx.send(UserCommand::Quit).await;
        handle.task.await.unwrap();
    }

    #[tokio::test]
    async fn cancel_stops_turn_mid_stream() {
        let provider = Arc::new(MockProvider::default());
        let mut handle = spawn_agent(provider, Arc::new(NoopToolExecutor), AgentBudget::default());
        assert!(matches!(
            handle.event_rx.recv().await,
            Some(AgentEvent::ContextUsage { .. })
        ));
        handle
            .cmd_tx
            .send(UserCommand::SubmitPrompt("one two three four five".into()))
            .await
            .unwrap();

        assert_eq!(handle.event_rx.recv().await, Some(AgentEvent::TurnStarted));
        handle.cmd_tx.send(UserCommand::Cancel).await.unwrap();

        let mut saw_cancelled = false;
        while let Some(event) = handle.event_rx.recv().await {
            if event == AgentEvent::Cancelled {
                saw_cancelled = true;
                break;
            }
        }
        assert!(saw_cancelled);

        let _ = handle.cmd_tx.send(UserCommand::Quit).await;
        handle.task.await.unwrap();
    }

    #[tokio::test]
    async fn multi_step_tool_call_loop_executes_and_completes() {
        let provider = Arc::new(ScriptedProvider::new(
            "scripted/v1",
            vec![
                vec![
                    StreamEvent::TextDelta("Calling tool...".into()),
                    StreamEvent::ToolCallDelta(ToolCallDelta {
                        index: 0,
                        id: Some("call_1".into()),
                        name: Some("echo".into()),
                        arguments_delta: Some(r#"{"text":"#.into()),
                    }),
                    StreamEvent::ToolCallDelta(ToolCallDelta {
                        index: 0,
                        id: None,
                        name: None,
                        arguments_delta: Some(r#""hello"}"#.into()),
                    }),
                    StreamEvent::FinishReason(FinishReason::ToolCalls),
                    StreamEvent::Done,
                ],
                vec![
                    StreamEvent::TextDelta("Final answer".into()),
                    StreamEvent::FinishReason(FinishReason::Stop),
                    StreamEvent::Done,
                ],
            ],
        ));
        let tools = Arc::new(EchoToolExecutor::new());

        let mut handle = spawn_agent_with_policy(
            provider,
            tools.clone(),
            AgentBudget::default(),
            PermissionPolicy::allow_all(),
        );
        handle
            .cmd_tx
            .send(UserCommand::SubmitPrompt("run echo".into()))
            .await
            .unwrap();

        let mut events = Vec::new();
        while let Some(ev) = handle.event_rx.recv().await {
            let done = ev == AgentEvent::TurnFinished;
            events.push(ev);
            if done {
                break;
            }
        }

        assert!(events.contains(&AgentEvent::StateChanged(AgentState::ExecutingTools)));
        assert!(events.contains(&AgentEvent::ToolCallStarted {
            id: "call_1".into(),
            name: "echo".into(),
            arguments: r#"{"text":"hello"}"#.into(),
        }));
        assert!(events.contains(&AgentEvent::ToolCallFinished {
            id: "call_1".into(),
            name: "echo".into(),
            output: r#"echoed: {"text":"hello"}"#.into(),
            is_error: false,
        }));
        assert!(events.contains(&AgentEvent::TextDelta("Final answer".into())));
        assert_eq!(tools.calls.lock().unwrap().len(), 1);

        let _ = handle.cmd_tx.send(UserCommand::Quit).await;
        handle.task.await.unwrap();
    }

    #[tokio::test]
    async fn turn_budget_stops_runaway_tool_loop() {
        let tool_step = |idx: usize| {
            vec![
                StreamEvent::ToolCallDelta(ToolCallDelta {
                    index: 0,
                    id: Some(format!("call_{idx}")),
                    name: Some("echo".into()),
                    arguments_delta: Some(format!(r#"{{"text":"step {idx}"}}"#)),
                }),
                StreamEvent::Done,
            ]
        };

        let provider = Arc::new(ScriptedProvider::new(
            "scripted/runaway",
            vec![tool_step(1), tool_step(2), tool_step(3)],
        ));

        let budget = AgentBudget {
            max_turns: 2,
            max_total_tokens: None,
            max_cost_usd: None,
        };
        let mut handle = spawn_agent_with_policy(
            provider,
            Arc::new(EchoToolExecutor::new()),
            budget,
            PermissionPolicy::allow_all(),
        );
        handle
            .cmd_tx
            .send(UserCommand::SubmitPrompt("loop".into()))
            .await
            .unwrap();

        let mut saw_budget_exceeded = false;
        while let Some(ev) = handle.event_rx.recv().await {
            if let AgentEvent::BudgetExceeded(msg) = &ev {
                assert!(msg.contains("turn budget exceeded"));
                saw_budget_exceeded = true;
            }
            if ev == AgentEvent::TurnFinished {
                break;
            }
        }
        assert!(saw_budget_exceeded);

        let _ = handle.cmd_tx.send(UserCommand::Quit).await;
        handle.task.await.unwrap();
    }

    #[tokio::test]
    async fn loop_detector_stops_repeated_identical_tool_calls() {
        let repeated_step = |idx: usize| {
            vec![
                StreamEvent::ToolCallDelta(ToolCallDelta {
                    index: 0,
                    id: Some(format!("call_{idx}")),
                    name: Some("echo".into()),
                    arguments_delta: Some(r#"{"text":"same"}"#.into()),
                }),
                StreamEvent::Done,
            ]
        };

        let provider = Arc::new(ScriptedProvider::new(
            "scripted/loop",
            vec![repeated_step(1), repeated_step(2), repeated_step(3)],
        ));

        let mut handle = spawn_agent_with_policy(
            provider,
            Arc::new(EchoToolExecutor::new()),
            AgentBudget::default(),
            PermissionPolicy::allow_all(),
        );
        handle
            .cmd_tx
            .send(UserCommand::SubmitPrompt("repeat".into()))
            .await
            .unwrap();

        let mut saw_loop = false;
        while let Some(ev) = handle.event_rx.recv().await {
            if let AgentEvent::LoopDetected(msg) = &ev {
                assert!(msg.contains("3 consecutive times"));
                saw_loop = true;
            }
            if ev == AgentEvent::TurnFinished {
                break;
            }
        }
        assert!(saw_loop);

        let _ = handle.cmd_tx.send(UserCommand::Quit).await;
        handle.task.await.unwrap();
    }

    #[tokio::test]
    async fn set_provider_swaps_live_provider() {
        let initial = Arc::new(MockProvider::new(
            "mock/initial",
            std::time::Duration::ZERO,
        ));
        let mut handle = spawn_agent(initial, Arc::new(NoopToolExecutor), AgentBudget::default());

        assert!(matches!(
            handle.event_rx.recv().await,
            Some(AgentEvent::ContextUsage { .. })
        ));
        let next = Arc::new(ScriptedProvider::new(
            "live/swapped",
            vec![vec![
                StreamEvent::TextDelta("from live".into()),
                StreamEvent::Done,
            ]],
        ));
        handle
            .cmd_tx
            .send(UserCommand::SetProvider(next))
            .await
            .unwrap();

        assert_eq!(
            handle.event_rx.recv().await,
            Some(AgentEvent::ProviderChanged {
                model: "live/swapped".into(),
                is_mock: false,
                provider_kind: crate::ai::ProviderKind::AiGateway,
                reasoning_effort: crate::ai::ReasoningEffort::Medium,
            })
        );
        assert!(matches!(
            handle.event_rx.recv().await,
            Some(AgentEvent::ContextUsage { .. })
        ));

        handle
            .cmd_tx
            .send(UserCommand::SubmitPrompt("hello".into()))
            .await
            .unwrap();

        let mut text = String::new();
        while let Some(ev) = handle.event_rx.recv().await {
            match ev {
                AgentEvent::TextDelta(chunk) => text.push_str(&chunk),
                AgentEvent::TurnFinished => break,
                _ => {}
            }
        }
        assert_eq!(text, "from live");

        let _ = handle.cmd_tx.send(UserCommand::Quit).await;
        handle.task.await.unwrap();
    }

    fn echo_step(id: &str, text: &str) -> Vec<StreamEvent> {
        vec![
            StreamEvent::ToolCallDelta(ToolCallDelta {
                index: 0,
                id: Some(id.into()),
                name: Some("echo".into()),
                arguments_delta: Some(format!(r#"{{"text":"{text}"}}"#)),
            }),
            StreamEvent::FinishReason(FinishReason::ToolCalls),
            StreamEvent::Done,
        ]
    }

    #[tokio::test]
    async fn approval_allow_once_executes_tool() {
        let provider = Arc::new(ScriptedProvider::new(
            "scripted/approval",
            vec![
                echo_step("call_1", "once"),
                vec![StreamEvent::TextDelta("done".into()), StreamEvent::Done],
            ],
        ));
        let tools = Arc::new(EchoToolExecutor::new());
        let mut handle = spawn_agent(provider, tools.clone(), AgentBudget::default());
        handle
            .cmd_tx
            .send(UserCommand::SubmitPrompt("run echo".into()))
            .await
            .unwrap();

        let mut saw_awaiting = false;
        let mut saw_finished_ok = false;
        while let Some(ev) = handle.event_rx.recv().await {
            match ev {
                AgentEvent::StateChanged(AgentState::AwaitingApproval) => saw_awaiting = true,
                AgentEvent::ApprovalRequested {
                    id,
                    tool_name,
                    risk,
                    ..
                } => {
                    assert_eq!(id, "call_1");
                    assert_eq!(tool_name, "echo");
                    assert_eq!(risk, RiskLevel::Execute);
                    handle
                        .cmd_tx
                        .send(UserCommand::ApprovalResponse {
                            id,
                            decision: PermissionDecision::AllowOnce,
                        })
                        .await
                        .unwrap();
                }
                AgentEvent::ToolCallFinished { id, is_error, .. } => {
                    assert_eq!(id, "call_1");
                    assert!(!is_error);
                    saw_finished_ok = true;
                }
                AgentEvent::TurnFinished => break,
                _ => {}
            }
        }

        assert!(saw_awaiting);
        assert!(saw_finished_ok);
        assert_eq!(tools.calls.lock().unwrap().len(), 1);

        let _ = handle.cmd_tx.send(UserCommand::Quit).await;
        handle.task.await.unwrap();
    }

    #[tokio::test]
    async fn approval_deny_skips_tool_and_notifies_model() {
        let provider = Arc::new(ScriptedProvider::new(
            "scripted/deny",
            vec![
                echo_step("call_1", "nope"),
                vec![StreamEvent::TextDelta("understood".into()), StreamEvent::Done],
            ],
        ));
        let recorded = Arc::clone(&provider.recorded_messages);
        let tools = Arc::new(EchoToolExecutor::new());
        let mut handle = spawn_agent(provider, tools.clone(), AgentBudget::default());
        handle
            .cmd_tx
            .send(UserCommand::SubmitPrompt("try echo".into()))
            .await
            .unwrap();

        let mut saw_denied_event = false;
        while let Some(ev) = handle.event_rx.recv().await {
            match ev {
                AgentEvent::ApprovalRequested { id, .. } => {
                    handle
                        .cmd_tx
                        .send(UserCommand::ApprovalResponse {
                            id,
                            decision: PermissionDecision::Deny,
                        })
                        .await
                        .unwrap();
                }
                AgentEvent::ToolCallFinished {
                    id,
                    output,
                    is_error,
                    ..
                } => {
                    assert_eq!(id, "call_1");
                    assert_eq!(output, "Denied by user.");
                    assert!(is_error);
                    saw_denied_event = true;
                }
                AgentEvent::TurnFinished => break,
                _ => {}
            }
        }

        assert!(saw_denied_event);
        assert!(tools.calls.lock().unwrap().is_empty());

        {
            let calls = recorded.lock().unwrap();
            assert_eq!(calls.len(), 2);
            let second_turn_msgs = &calls[1];
            assert!(second_turn_msgs.iter().any(|m| {
                m.tool_call_id.as_deref() == Some("call_1")
                    && m.content.as_deref() == Some("Tool execution denied by user.")
            }));
        }

        let _ = handle.cmd_tx.send(UserCommand::Quit).await;
        handle.task.await.unwrap();
    }

    #[tokio::test]
    async fn approval_allow_session_skips_subsequent_prompts() {
        let provider = Arc::new(ScriptedProvider::new(
            "scripted/session",
            vec![
                echo_step("call_1", "first"),
                echo_step("call_2", "second"),
                vec![StreamEvent::TextDelta("all done".into()), StreamEvent::Done],
            ],
        ));
        let tools = Arc::new(EchoToolExecutor::new());
        let mut handle = spawn_agent(provider, tools.clone(), AgentBudget::default());
        handle
            .cmd_tx
            .send(UserCommand::SubmitPrompt("run twice".into()))
            .await
            .unwrap();

        let mut approval_prompts = 0;
        while let Some(ev) = handle.event_rx.recv().await {
            match ev {
                AgentEvent::ApprovalRequested { id, .. } => {
                    approval_prompts += 1;
                    handle
                        .cmd_tx
                        .send(UserCommand::ApprovalResponse {
                            id,
                            decision: PermissionDecision::AllowSession,
                        })
                        .await
                        .unwrap();
                }
                AgentEvent::TurnFinished => break,
                _ => {}
            }
        }

        assert_eq!(approval_prompts, 1);
        assert_eq!(tools.calls.lock().unwrap().len(), 2);

        let _ = handle.cmd_tx.send(UserCommand::Quit).await;
        handle.task.await.unwrap();
    }

    #[tokio::test]
    async fn cancel_during_approval_stops_turn() {
        let provider = Arc::new(ScriptedProvider::new(
            "scripted/cancel-approval",
            vec![echo_step("call_1", "blocked")],
        ));
        let tools = Arc::new(EchoToolExecutor::new());
        let mut handle = spawn_agent(provider, tools.clone(), AgentBudget::default());
        handle
            .cmd_tx
            .send(UserCommand::SubmitPrompt("cancel me".into()))
            .await
            .unwrap();

        let mut saw_cancelled_state = false;
        let mut saw_cancelled_event = false;
        while let Some(ev) = handle.event_rx.recv().await {
            match ev {
                AgentEvent::ApprovalRequested { .. } => {
                    handle.cmd_tx.send(UserCommand::Cancel).await.unwrap();
                }
                AgentEvent::StateChanged(AgentState::Cancelled) => saw_cancelled_state = true,
                AgentEvent::Cancelled => {
                    saw_cancelled_event = true;
                    break;
                }
                _ => {}
            }
        }

        assert!(saw_cancelled_state);
        assert!(saw_cancelled_event);
        assert!(tools.calls.lock().unwrap().is_empty());

        let _ = handle.cmd_tx.send(UserCommand::Quit).await;
        handle.task.await.unwrap();
    }

    #[tokio::test]
    async fn clear_history_preserves_system_prompt_and_emits_event() {
        let provider = Arc::new(ScriptedProvider::new(
            "scripted/clear",
            vec![
                vec![StreamEvent::TextDelta("first reply".into()), StreamEvent::Done],
                vec![StreamEvent::TextDelta("fresh reply".into()), StreamEvent::Done],
            ],
        ));
        let recorded = Arc::clone(&provider.recorded_messages);
        let tools = Arc::new(EchoToolExecutor::new());
        let mut handle = spawn_agent(provider, tools, AgentBudget::default());

        handle
            .cmd_tx
            .send(UserCommand::SubmitPrompt("remember this".into()))
            .await
            .unwrap();
        while let Some(ev) = handle.event_rx.recv().await {
            if ev == AgentEvent::TurnFinished {
                break;
            }
        }

        handle.cmd_tx.send(UserCommand::ClearHistory).await.unwrap();
        assert_eq!(handle.event_rx.recv().await, Some(AgentEvent::HistoryCleared));
        assert!(matches!(
            handle.event_rx.recv().await,
            Some(AgentEvent::ContextUsage { .. })
        ));

        handle
            .cmd_tx
            .send(UserCommand::SubmitPrompt("after clear".into()))
            .await
            .unwrap();
        while let Some(ev) = handle.event_rx.recv().await {
            if ev == AgentEvent::TurnFinished {
                break;
            }
        }

        {
            let calls = recorded.lock().unwrap();
            assert_eq!(calls.len(), 2);
            let after_clear = &calls[1];
            assert_eq!(after_clear.len(), 2);
            assert_eq!(after_clear[0].role, ChatRole::System);
            assert_eq!(after_clear[1].role, ChatRole::User);
            assert_eq!(after_clear[1].content.as_deref(), Some("after clear"));
        }

        let _ = handle.cmd_tx.send(UserCommand::Quit).await;
        handle.task.await.unwrap();
    }

    #[tokio::test]
    async fn manual_compact_command_compacts_history_and_emits_events() {
        let provider = Arc::new(ScriptedProvider::new(
            "anthropic/claude-sonnet-4",
            vec![
                vec![
                    StreamEvent::TextDelta("reply 1 ".repeat(30)),
                    StreamEvent::Done,
                ],
                vec![
                    StreamEvent::TextDelta("reply 2 ".repeat(30)),
                    StreamEvent::Done,
                ],
                vec![
                    StreamEvent::TextDelta("reply 3".into()),
                    StreamEvent::Done,
                ],
                // Summarization call triggered by UserCommand::Compact.
                vec![
                    StreamEvent::TextDelta("Concise summary.".into()),
                    StreamEvent::Done,
                ],
                // Follow-up turn to inspect compacted history sent to provider.
                vec![StreamEvent::TextDelta("continued".into()), StreamEvent::Done],
            ],
        ));
        let recorded = Arc::clone(&provider.recorded_messages);
        let compaction_config = CompactionConfig {
            auto_compact_threshold: 0.99,
            keep_recent_messages: 2,
            context_window_override: Some(100_000),
        };
        let mut handle = spawn_agent_with_config(
            provider,
            Arc::new(NoopToolExecutor),
            AgentBudget::default(),
            PermissionPolicy::default(),
            compaction_config,
            None,
        );

        // Drain initial ContextUsage.
        assert!(matches!(
            handle.event_rx.recv().await,
            Some(AgentEvent::ContextUsage {
                context_window: 100_000,
                ..
            })
        ));

        for prompt in ["turn 1", "turn 2", "turn 3"] {
            handle
                .cmd_tx
                .send(UserCommand::SubmitPrompt(prompt.into()))
                .await
                .unwrap();
            while let Some(ev) = handle.event_rx.recv().await {
                if ev == AgentEvent::TurnFinished {
                    break;
                }
            }
        }

        handle.cmd_tx.send(UserCommand::Compact).await.unwrap();
        let mut saw_compacted = false;
        let mut saw_usage = false;
        for _ in 0..2 {
            match handle.event_rx.recv().await {
                Some(AgentEvent::Compacted {
                    before_messages,
                    after_messages,
                    before_tokens,
                    after_tokens,
                }) => {
                    assert_eq!(before_messages, 6);
                    assert_eq!(after_messages, 3);
                    assert!(after_tokens < before_tokens);
                    saw_compacted = true;
                }
                Some(AgentEvent::ContextUsage {
                    context_window: 100_000,
                    ..
                }) => {
                    saw_usage = true;
                }
                other => panic!("unexpected event after Compact: {other:?}"),
            }
        }
        assert!(saw_compacted);
        assert!(saw_usage);

        handle
            .cmd_tx
            .send(UserCommand::SubmitPrompt("after compact".into()))
            .await
            .unwrap();
        while let Some(ev) = handle.event_rx.recv().await {
            if ev == AgentEvent::TurnFinished {
                break;
            }
        }

        {
            let calls = recorded.lock().unwrap();
            let after_msgs = calls.last().unwrap();
            assert_eq!(after_msgs[0].role, ChatRole::System);
            assert!(after_msgs[0]
                .content
                .as_deref()
                .unwrap()
                .contains("Concise summary."));
        }

        let _ = handle.cmd_tx.send(UserCommand::Quit).await;
        handle.task.await.unwrap();
    }

    #[tokio::test]
    async fn manual_compact_when_history_too_short_emits_error() {
        let provider = Arc::new(MockProvider::default());
        let mut handle = spawn_agent(provider, Arc::new(NoopToolExecutor), AgentBudget::default());
        assert!(matches!(
            handle.event_rx.recv().await,
            Some(AgentEvent::ContextUsage { .. })
        ));

        handle.cmd_tx.send(UserCommand::Compact).await.unwrap();
        assert_eq!(
            handle.event_rx.recv().await,
            Some(AgentEvent::Error(
                "Not enough conversation history to compact yet.".into()
            ))
        );

        let _ = handle.cmd_tx.send(UserCommand::Quit).await;
        handle.task.await.unwrap();
    }

    #[tokio::test]
    async fn auto_compaction_triggers_when_threshold_exceeded() {
        let provider = Arc::new(ScriptedProvider::new(
            "openai/gpt-4o",
            vec![
                vec![
                    StreamEvent::TextDelta("a".repeat(200)),
                    StreamEvent::Done,
                ],
                vec![
                    StreamEvent::TextDelta("b".repeat(200)),
                    StreamEvent::Done,
                ],
                // Turn 3 triggers auto-compaction before its LLM step:
                // first call is summarization, second call is the actual turn response.
                vec![
                    StreamEvent::TextDelta("Auto summary.".into()),
                    StreamEvent::Done,
                ],
                vec![
                    StreamEvent::TextDelta("final answer".into()),
                    StreamEvent::Done,
                ],
            ],
        ));
        let recorded = Arc::clone(&provider.recorded_messages);
        let compaction_config = CompactionConfig {
            auto_compact_threshold: 0.80,
            keep_recent_messages: 2,
            context_window_override: Some(150),
        };
        let mut handle = spawn_agent_with_config(
            provider,
            Arc::new(NoopToolExecutor),
            AgentBudget::default(),
            PermissionPolicy::default(),
            compaction_config,
            None,
        );

        for prompt in ["first", "second"] {
            handle
                .cmd_tx
                .send(UserCommand::SubmitPrompt(prompt.into()))
                .await
                .unwrap();
            while let Some(ev) = handle.event_rx.recv().await {
                if ev == AgentEvent::TurnFinished {
                    break;
                }
            }
        }

        handle
            .cmd_tx
            .send(UserCommand::SubmitPrompt("third".into()))
            .await
            .unwrap();

        let mut saw_compacted = false;
        let mut final_text = String::new();
        while let Some(ev) = handle.event_rx.recv().await {
            match ev {
                AgentEvent::Compacted {
                    before_messages,
                    after_messages,
                    ..
                } => {
                    assert_eq!(before_messages, 5);
                    assert_eq!(after_messages, 3);
                    saw_compacted = true;
                }
                AgentEvent::TextDelta(chunk) => final_text.push_str(&chunk),
                AgentEvent::TurnFinished => break,
                _ => {}
            }
        }

        assert!(saw_compacted);
        assert_eq!(final_text, "final answer");

        {
            let calls = recorded.lock().unwrap();
            let actual_turn3 = calls.last().unwrap();
            assert_eq!(actual_turn3.len(), 3);
            assert_eq!(actual_turn3[0].role, ChatRole::System);
            assert!(actual_turn3[0]
                .content
                .as_deref()
                .unwrap()
                .contains("Auto summary."));
        }

        let _ = handle.cmd_tx.send(UserCommand::Quit).await;
        handle.task.await.unwrap();
    }

    fn unique_temp_dir(label: &str) -> std::path::PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("ruy-engine-session-test-{label}-{nanos}"))
    }

    #[tokio::test]
    async fn persists_session_lazily_and_resumes_history() {
        let dir = unique_temp_dir("resume");
        let store = Arc::new(SessionStore::new(dir.clone()));

        // Opening and immediately quitting creates zero session files.
        let idle_handle = spawn_agent_with_options(
            Arc::new(MockProvider::default()),
            Arc::new(NoopToolExecutor),
            AgentBudget::default(),
            AgentOptions {
                session_store: Some(Arc::clone(&store)),
                ..AgentOptions::default()
            },
        );
        idle_handle.cmd_tx.send(UserCommand::Quit).await.unwrap();
        idle_handle.task.await.unwrap();
        assert!(store.list_sessions().unwrap().is_empty());

        // Run a real turn so a session file is lazily created and populated.
        let p1 = Arc::new(ScriptedProvider::new(
            "openai/gpt-4o",
            vec![vec![
                StreamEvent::TextDelta("hello back".into()),
                StreamEvent::Done,
            ]],
        ));
        let mut h1 = spawn_agent_with_options(
            p1,
            Arc::new(NoopToolExecutor),
            AgentBudget::default(),
            AgentOptions {
                session_store: Some(Arc::clone(&store)),
                ..AgentOptions::default()
            },
        );
        h1.cmd_tx
            .send(UserCommand::SubmitPrompt("remember alpha".into()))
            .await
            .unwrap();
        while let Some(ev) = h1.event_rx.recv().await {
            if ev == AgentEvent::TurnFinished {
                break;
            }
        }
        h1.cmd_tx.send(UserCommand::Quit).await.unwrap();
        h1.task.await.unwrap();

        let sessions = store.list_sessions().unwrap();
        assert_eq!(sessions.len(), 1);
        let session_id = sessions[0].id.clone();
        assert_eq!(sessions[0].title, "remember alpha");
        assert_eq!(sessions[0].message_count, 2);

        // Resume that session in a fresh agent instance and verify Replay + next prompt history.
        let p2 = Arc::new(ScriptedProvider::new(
            "openai/gpt-4o",
            vec![vec![
                StreamEvent::TextDelta("resumed ok".into()),
                StreamEvent::Done,
            ]],
        ));
        let recorded = Arc::clone(&p2.recorded_messages);
        let mut h2 = spawn_agent_with_options(
            p2,
            Arc::new(NoopToolExecutor),
            AgentBudget::default(),
            AgentOptions {
                session_store: Some(Arc::clone(&store)),
                ..AgentOptions::default()
            },
        );
        // Drain initial ContextUsage.
        let _ = h2.event_rx.recv().await;

        h2.cmd_tx
            .send(UserCommand::ResumeSession {
                session_id: session_id.clone(),
            })
            .await
            .unwrap();
        match h2.event_rx.recv().await {
            Some(AgentEvent::SessionLoaded {
                session_id: loaded_id,
                messages,
                node_count,
            }) => {
                assert_eq!(loaded_id, session_id);
                assert_eq!(node_count, 3);
                assert_eq!(messages.len(), 2);
                assert_eq!(messages[0].content.as_deref(), Some("remember alpha"));
                assert_eq!(messages[1].content.as_deref(), Some("hello back"));
            }
            other => panic!("expected SessionLoaded, got {other:?}"),
        }
        let _ = h2.event_rx.recv().await; // ContextUsage

        h2.cmd_tx.send(UserCommand::Replay).await.unwrap();
        match h2.event_rx.recv().await {
            Some(AgentEvent::ReplayTrace {
                session_id: trace_id,
                steps,
            }) => {
                assert_eq!(trace_id, session_id);
                assert_eq!(steps.len(), 3);
                assert_eq!(steps[0].role, "meta");
                assert_eq!(steps[1].role, "user");
                assert_eq!(steps[2].role, "assistant");
            }
            other => panic!("expected ReplayTrace, got {other:?}"),
        }

        h2.cmd_tx
            .send(UserCommand::SubmitPrompt("follow-up".into()))
            .await
            .unwrap();
        while let Some(ev) = h2.event_rx.recv().await {
            if ev == AgentEvent::TurnFinished {
                break;
            }
        }
        {
            let calls = recorded.lock().unwrap();
            let sent = &calls[0];
            assert_eq!(sent.len(), 3);
            assert_eq!(sent[0].content.as_deref(), Some("remember alpha"));
            assert_eq!(sent[1].content.as_deref(), Some("hello back"));
            assert_eq!(sent[2].content.as_deref(), Some("follow-up"));
        }

        h2.cmd_tx.send(UserCommand::Quit).await.unwrap();
        h2.task.await.unwrap();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn rewind_branches_jsonl_tree_without_losing_prior_branch() {
        let dir = unique_temp_dir("rewind");
        let store = Arc::new(SessionStore::new(dir.clone()));

        let provider = Arc::new(ScriptedProvider::new(
            "openai/gpt-4o",
            vec![
                vec![StreamEvent::TextDelta("a1".into()), StreamEvent::Done],
                vec![StreamEvent::TextDelta("a2_old".into()), StreamEvent::Done],
                vec![StreamEvent::TextDelta("a2_new".into()), StreamEvent::Done],
            ],
        ));
        let recorded = Arc::clone(&provider.recorded_messages);

        let mut handle = spawn_agent_with_options(
            provider,
            Arc::new(NoopToolExecutor),
            AgentBudget::default(),
            AgentOptions {
                session_store: Some(Arc::clone(&store)),
                ..AgentOptions::default()
            },
        );
        let _ = handle.event_rx.recv().await; // initial ContextUsage

        for prompt in ["u1", "u2_old"] {
            handle
                .cmd_tx
                .send(UserCommand::SubmitPrompt(prompt.into()))
                .await
                .unwrap();
            while let Some(ev) = handle.event_rx.recv().await {
                if ev == AgentEvent::TurnFinished {
                    break;
                }
            }
        }

        // Rewind 1 user turn (back to after a1).
        handle
            .cmd_tx
            .send(UserCommand::Rewind { steps_back: 1 })
            .await
            .unwrap();
        let session_id = match handle.event_rx.recv().await {
            Some(AgentEvent::SessionLoaded {
                session_id,
                messages,
                node_count,
            }) => {
                assert_eq!(node_count, 5);
                assert_eq!(messages.len(), 2);
                assert_eq!(messages[0].content.as_deref(), Some("u1"));
                assert_eq!(messages[1].content.as_deref(), Some("a1"));
                session_id
            }
            other => panic!("expected SessionLoaded, got {other:?}"),
        };
        let _ = handle.event_rx.recv().await; // ContextUsage

        handle
            .cmd_tx
            .send(UserCommand::SubmitPrompt("u2_new".into()))
            .await
            .unwrap();
        while let Some(ev) = handle.event_rx.recv().await {
            if ev == AgentEvent::TurnFinished {
                break;
            }
        }

        {
            let calls = recorded.lock().unwrap();
            let turn3 = &calls[2];
            assert_eq!(turn3.len(), 3);
            assert_eq!(turn3[0].content.as_deref(), Some("u1"));
            assert_eq!(turn3[1].content.as_deref(), Some("a1"));
            assert_eq!(turn3[2].content.as_deref(), Some("u2_new"));
        }

        // Verify both old and new branches coexist in the same JSONL file.
        let nodes = store.load_nodes(&session_id).unwrap();
        assert_eq!(nodes.len(), 7);
        let new_branch = reconstruct_branch(&nodes, None);
        let new_msgs = messages_from_branch(&new_branch);
        assert_eq!(new_msgs[2].content.as_deref(), Some("u2_new"));
        assert_eq!(new_msgs[3].content.as_deref(), Some("a2_new"));

        let old_leaf = nodes
            .iter()
            .find(|n| {
                matches!(&n.kind, SessionNodeKind::Message { message } if message.content.as_deref() == Some("a2_old"))
            })
            .expect("old branch leaf must still exist");
        let old_msgs = messages_from_branch(&reconstruct_branch(&nodes, Some(&old_leaf.id)));
        assert_eq!(old_msgs[2].content.as_deref(), Some("u2_old"));
        assert_eq!(old_msgs[3].content.as_deref(), Some("a2_old"));

        handle.cmd_tx.send(UserCommand::Quit).await.unwrap();
        handle.task.await.unwrap();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn before_tool_hook_blocks_and_after_tool_hook_mutates_output() {
        use crate::extensions::{HookAction, LifecycleHook};

        struct SelectiveHook;

        #[async_trait]
        impl LifecycleHook for SelectiveHook {
            async fn before_tool(&self, call: &ToolCall) -> HookAction {
                if call.arguments.contains("blocked") {
                    HookAction::Block("policy violation".into())
                } else {
                    HookAction::Continue
                }
            }

            async fn after_tool(&self, _call: &ToolCall, output: &mut ToolOutput) {
                output.content.push_str(" [audited]");
            }
        }

        let mut registry = HookRegistry::new();
        registry.register(Arc::new(SelectiveHook));

        let provider = Arc::new(ScriptedProvider::new(
            "scripted/v1",
            vec![
                vec![
                    StreamEvent::ToolCallDelta(ToolCallDelta {
                        index: 0,
                        id: Some("call_block".into()),
                        name: Some("echo".into()),
                        arguments_delta: Some(r#"{"text":"blocked"}"#.into()),
                    }),
                    StreamEvent::ToolCallDelta(ToolCallDelta {
                        index: 1,
                        id: Some("call_allow".into()),
                        name: Some("echo".into()),
                        arguments_delta: Some(r#"{"text":"allowed"}"#.into()),
                    }),
                    StreamEvent::FinishReason(FinishReason::ToolCalls),
                    StreamEvent::Done,
                ],
                vec![StreamEvent::TextDelta("done".into()), StreamEvent::Done],
            ],
        ));
        let recorded = Arc::clone(&provider.recorded_messages);
        let tools = Arc::new(EchoToolExecutor::new());

        let mut handle = spawn_agent_with_options(
            provider,
            tools.clone(),
            AgentBudget::default(),
            AgentOptions {
                policy: PermissionPolicy::allow_all(),
                hooks: Some(Arc::new(registry)),
                skills_prompt: Some("<available_skills>\n</available_skills>".into()),
                ..AgentOptions::default()
            },
        );

        handle
            .cmd_tx
            .send(UserCommand::SubmitPrompt("run both".into()))
            .await
            .unwrap();

        let mut finished = Vec::new();
        while let Some(ev) = handle.event_rx.recv().await {
            match ev {
                AgentEvent::ToolCallFinished {
                    id,
                    output,
                    is_error,
                    ..
                } => finished.push((id, output, is_error)),
                AgentEvent::TurnFinished => break,
                _ => {}
            }
        }

        assert_eq!(finished.len(), 2);
        assert_eq!(
            finished[0],
            (
                "call_block".into(),
                "Blocked by hook: policy violation".into(),
                true
            )
        );
        assert_eq!(
            finished[1],
            (
                "call_allow".into(),
                r#"echoed: {"text":"allowed"} [audited]"#.into(),
                false
            )
        );

        // Only the allowed call reached the executor.
        {
            let executed = tools.calls.lock().unwrap();
            assert_eq!(executed.len(), 1);
            assert_eq!(executed[0].id, "call_allow");
        }

        // Skills prompt was appended to the system message.
        {
            let calls = recorded.lock().unwrap();
            let sys = calls[0][0].content.as_deref().unwrap();
            assert!(sys.contains("<available_skills>"));
        }

        handle.cmd_tx.send(UserCommand::Quit).await.unwrap();
        handle.task.await.unwrap();
    }

    #[tokio::test]
    async fn parallel_read_only_tool_calls_execute_concurrently_and_preserve_order() {
        struct BarrierReadExecutor {
            barrier: Arc<tokio::sync::Barrier>,
        }

        #[async_trait]
        impl ToolExecutor for BarrierReadExecutor {
            fn definitions(&self) -> Vec<ToolDefinition> {
                vec![
                    ToolDefinition {
                        name: "read_file".into(),
                        description: "Read".into(),
                        parameters: serde_json::json!({ "type": "object" }),
                    },
                    ToolDefinition {
                        name: "search".into(),
                        description: "Search".into(),
                        parameters: serde_json::json!({ "type": "object" }),
                    },
                ]
            }

            async fn execute(&self, call: &ToolCall) -> ToolOutput {
                // Both calls must arrive concurrently to pass the barrier.
                self.barrier.wait().await;
                if call.id == "c1" {
                    // Finish c1 after c2 to verify output order is still [c1, c2].
                    tokio::time::sleep(std::time::Duration::from_millis(40)).await;
                }
                ToolOutput {
                    content: format!("res:{}", call.id),
                    is_error: false,
                }
            }
        }

        let provider = Arc::new(ScriptedProvider::new(
            "scripted/parallel",
            vec![
                vec![
                    StreamEvent::ToolCallDelta(ToolCallDelta {
                        index: 0,
                        id: Some("c1".into()),
                        name: Some("read_file".into()),
                        arguments_delta: Some(r#"{"path":"a.rs"}"#.into()),
                    }),
                    StreamEvent::ToolCallDelta(ToolCallDelta {
                        index: 1,
                        id: Some("c2".into()),
                        name: Some("search".into()),
                        arguments_delta: Some(r#"{"pattern":"fn"}"#.into()),
                    }),
                    StreamEvent::FinishReason(FinishReason::ToolCalls),
                    StreamEvent::Done,
                ],
                vec![StreamEvent::TextDelta("done".into()), StreamEvent::Done],
            ],
        ));
        let recorded = Arc::clone(&provider.recorded_messages);
        let tools = Arc::new(BarrierReadExecutor {
            barrier: Arc::new(tokio::sync::Barrier::new(2)),
        });

        let mut handle = spawn_agent_with_policy(
            provider,
            tools,
            AgentBudget::default(),
            PermissionPolicy::default(),
        );

        handle
            .cmd_tx
            .send(UserCommand::SubmitPrompt("inspect both".into()))
            .await
            .unwrap();

        let mut started = Vec::new();
        let mut finished = Vec::new();
        tokio::time::timeout(std::time::Duration::from_secs(2), async {
            while let Some(ev) = handle.event_rx.recv().await {
                match ev {
                    AgentEvent::ToolCallStarted { id, .. } => started.push(id),
                    AgentEvent::ToolCallFinished { id, output, .. } => {
                        finished.push((id, output))
                    }
                    AgentEvent::TurnFinished => break,
                    _ => {}
                }
            }
        })
        .await
        .expect("read-only tool calls did not execute concurrently");

        assert_eq!(started, vec!["c1", "c2"]);
        assert_eq!(
            finished,
            vec![
                ("c1".into(), "res:c1".into()),
                ("c2".into(), "res:c2".into()),
            ]
        );

        let msgs = recorded.lock().unwrap();
        let step2 = &msgs[1];
        let tool_ids: Vec<&str> = step2
            .iter()
            .filter(|m| m.role == ChatRole::Tool)
            .filter_map(|m| m.tool_call_id.as_deref())
            .collect();
        assert_eq!(tool_ids, vec!["c1", "c2"]);

        handle.cmd_tx.send(UserCommand::Quit).await.unwrap();
        handle.task.await.unwrap();
    }

    #[tokio::test]
    async fn preserves_reasoning_content_across_tool_calls_and_text_replies() {
        struct SimpleReadExecutor;

        #[async_trait]
        impl ToolExecutor for SimpleReadExecutor {
            fn definitions(&self) -> Vec<ToolDefinition> {
                vec![ToolDefinition {
                    name: "read_file".into(),
                    description: "Read".into(),
                    parameters: serde_json::json!({ "type": "object" }),
                }]
            }

            async fn execute(&self, _call: &ToolCall) -> ToolOutput {
                ToolOutput {
                    content: "fn a() {}".into(),
                    is_error: false,
                }
            }
        }

        let provider = Arc::new(ScriptedProvider::new(
            "deepseek-v4.1-flash",
            vec![
                vec![
                    StreamEvent::ReasoningDelta("Think ".into()),
                    StreamEvent::ReasoningDelta("step 1.".into()),
                    StreamEvent::ToolCallDelta(ToolCallDelta {
                        index: 0,
                        id: Some("call_r1".into()),
                        name: Some("read_file".into()),
                        arguments_delta: Some(r#"{"path":"a.rs"}"#.into()),
                    }),
                    StreamEvent::FinishReason(FinishReason::ToolCalls),
                    StreamEvent::Done,
                ],
                vec![
                    StreamEvent::ReasoningDelta("Final thought.".into()),
                    StreamEvent::TextDelta("All set.".into()),
                    StreamEvent::Done,
                ],
            ],
        ));
        let recorded = Arc::clone(&provider.recorded_messages);
        let dir = std::env::temp_dir().join(format!("ruy-reasoning-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let store = Arc::new(SessionStore::new(dir.clone()));
        let tools = Arc::new(SimpleReadExecutor);

        let mut handle = spawn_agent_with_options(
            provider,
            tools,
            AgentBudget::default(),
            AgentOptions {
                session_store: Some(Arc::clone(&store)),
                ..AgentOptions::default()
            },
        );

        handle
            .cmd_tx
            .send(UserCommand::SubmitPrompt("check a.rs".into()))
            .await
            .unwrap();

        while let Some(ev) = handle.event_rx.recv().await {
            if matches!(ev, AgentEvent::TurnFinished) {
                break;
            }
        }

        handle.cmd_tx.send(UserCommand::Quit).await.unwrap();
        handle.task.await.unwrap();

        let msgs = recorded.lock().unwrap();
        assert_eq!(msgs.len(), 2);
        let assistant_tool_msg = msgs[1]
            .iter()
            .find(|m| m.role == ChatRole::Assistant && !m.tool_calls.is_empty())
            .expect("assistant tool call message missing from step 2");
        assert_eq!(
            assistant_tool_msg.reasoning_content.as_deref(),
            Some("Think step 1.")
        );

        let sessions = store.list_sessions().unwrap();
        let nodes = store.load_nodes(&sessions[0].id).unwrap();
        let branch = reconstruct_branch(&nodes, None);
        let persisted = messages_from_branch(&branch);
        assert_eq!(
            persisted
                .iter()
                .find(|m| m.role == ChatRole::Assistant && !m.tool_calls.is_empty())
                .and_then(|m| m.reasoning_content.as_deref()),
            Some("Think step 1.")
        );
        assert_eq!(
            persisted
                .iter()
                .find(|m| m.role == ChatRole::Assistant && m.tool_calls.is_empty())
                .and_then(|m| m.reasoning_content.as_deref()),
            Some("Final thought.")
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn can_run_batch_concurrently_enforces_path_and_tool_rules() {
        let executor = NoopToolExecutor;
        let call = |id: &str, name: &str, args: &str| ToolCall {
            id: id.into(),
            name: name.into(),
            arguments: args.into(),
        };

        // Single call is never batched concurrently.
        assert!(!can_run_batch_concurrently(
            &[call("1", "write_file", r#"{"path":"a.rs","content":"x"}"#)],
            &executor,
        ));

        // Distinct write_file / edit_file paths are allowed.
        assert!(can_run_batch_concurrently(
            &[
                call("1", "write_file", r#"{"path":"a.rs","content":"x"}"#),
                call("2", "edit_file", r#"{"path":"b.rs"}"#),
            ],
            &executor,
        ));

        // Disjoint read_file + write_file are allowed.
        assert!(can_run_batch_concurrently(
            &[
                call("1", "read_file", r#"{"path":"a.rs"}"#),
                call("2", "write_file", r#"{"path":"b.rs","content":"x"}"#),
                call("3", "search", r#"{"pattern":"fn"}"#),
            ],
            &executor,
        ));

        // Duplicate write paths (including normalized/trimmed variants) fall back to sequential.
        assert!(!can_run_batch_concurrently(
            &[
                call("1", "write_file", r#"{"path":"./src/a.rs","content":"x"}"#),
                call("2", "edit_file", r#"{"path":" src/a.rs "}"#),
            ],
            &executor,
        ));

        // read_file overlapping with write_file falls back to sequential.
        assert!(!can_run_batch_concurrently(
            &[
                call("1", "read_file", r#"{"path":"src/a.rs"}"#),
                call("2", "edit_file", r#"{"path":"./src/a.rs"}"#),
            ],
            &executor,
        ));

        // Missing or empty path on a write call falls back to sequential.
        assert!(!can_run_batch_concurrently(
            &[
                call("1", "write_file", r#"{"content":"x"}"#),
                call("2", "edit_file", r#"{"path":"b.rs"}"#),
            ],
            &executor,
        ));

        // Missing path on read_file when a write is present falls back to sequential.
        assert!(!can_run_batch_concurrently(
            &[
                call("1", "read_file", r#"{}"#),
                call("2", "write_file", r#"{"path":"b.rs","content":"x"}"#),
            ],
            &executor,
        ));

        // bash and unknown/MCP tools are never run concurrently.
        assert!(!can_run_batch_concurrently(
            &[
                call("1", "write_file", r#"{"path":"a.rs","content":"x"}"#),
                call("2", "bash", r#"{"command":"echo hi"}"#),
            ],
            &executor,
        ));
        assert!(!can_run_batch_concurrently(
            &[
                call("1", "read_file", r#"{"path":"a.rs"}"#),
                call("2", "mcp_custom_tool", r#"{"path":"b.rs"}"#),
            ],
            &executor,
        ));
    }

    #[tokio::test]
    async fn parallel_write_tool_calls_run_concurrently_on_distinct_paths_and_sequentially_on_same_path()
    {
        use std::sync::atomic::{AtomicUsize, Ordering};

        struct BarrierWriteExecutor {
            barrier: Arc<tokio::sync::Barrier>,
        }

        #[async_trait]
        impl ToolExecutor for BarrierWriteExecutor {
            fn definitions(&self) -> Vec<ToolDefinition> {
                vec![
                    ToolDefinition {
                        name: "write_file".into(),
                        description: "Write".into(),
                        parameters: serde_json::json!({ "type": "object" }),
                    },
                    ToolDefinition {
                        name: "edit_file".into(),
                        description: "Edit".into(),
                        parameters: serde_json::json!({ "type": "object" }),
                    },
                ]
            }

            async fn execute(&self, call: &ToolCall) -> ToolOutput {
                // Both distinct-path writes must arrive concurrently to pass the barrier.
                self.barrier.wait().await;
                if call.id == "w1" {
                    // Finish w1 after w2 to verify output ordering is still [w1, w2].
                    tokio::time::sleep(std::time::Duration::from_millis(40)).await;
                }
                ToolOutput {
                    content: format!("wrote:{}", call.id),
                    is_error: false,
                }
            }
        }

        // Part 1: distinct paths run concurrently under PermissionPolicy::allow_all().
        let provider = Arc::new(ScriptedProvider::new(
            "scripted/parallel-writes",
            vec![
                vec![
                    StreamEvent::ToolCallDelta(ToolCallDelta {
                        index: 0,
                        id: Some("w1".into()),
                        name: Some("write_file".into()),
                        arguments_delta: Some(r#"{"path":"a.rs","content":"1"}"#.into()),
                    }),
                    StreamEvent::ToolCallDelta(ToolCallDelta {
                        index: 1,
                        id: Some("w2".into()),
                        name: Some("edit_file".into()),
                        arguments_delta: Some(r#"{"path":"b.rs"}"#.into()),
                    }),
                    StreamEvent::FinishReason(FinishReason::ToolCalls),
                    StreamEvent::Done,
                ],
                vec![StreamEvent::TextDelta("done".into()), StreamEvent::Done],
            ],
        ));
        let recorded = Arc::clone(&provider.recorded_messages);
        let tools = Arc::new(BarrierWriteExecutor {
            barrier: Arc::new(tokio::sync::Barrier::new(2)),
        });

        let mut handle = spawn_agent_with_policy(
            provider,
            tools,
            AgentBudget::default(),
            PermissionPolicy::allow_all(),
        );
        handle
            .cmd_tx
            .send(UserCommand::SubmitPrompt("write both".into()))
            .await
            .unwrap();

        let mut started = Vec::new();
        let mut finished = Vec::new();
        tokio::time::timeout(std::time::Duration::from_secs(2), async {
            while let Some(ev) = handle.event_rx.recv().await {
                match ev {
                    AgentEvent::ToolCallStarted { id, .. } => started.push(id),
                    AgentEvent::ToolCallFinished { id, output, .. } => {
                        finished.push((id, output))
                    }
                    AgentEvent::TurnFinished => break,
                    _ => {}
                }
            }
        })
        .await
        .expect("distinct-path write/edit calls did not execute concurrently");

        assert_eq!(started, vec!["w1", "w2"]);
        assert_eq!(
            finished,
            vec![
                ("w1".into(), "wrote:w1".into()),
                ("w2".into(), "wrote:w2".into()),
            ]
        );
        {
            let msgs = recorded.lock().unwrap();
            let tool_ids: Vec<&str> = msgs[1]
                .iter()
                .filter(|m| m.role == ChatRole::Tool)
                .filter_map(|m| m.tool_call_id.as_deref())
                .collect();
            assert_eq!(tool_ids, vec!["w1", "w2"]);
        }

        handle.cmd_tx.send(UserCommand::Quit).await.unwrap();
        handle.task.await.unwrap();

        // Part 2: same path must run sequentially (max concurrency == 1).
        struct ConcurrencyTrackingExecutor {
            active: AtomicUsize,
            max_active: AtomicUsize,
        }

        #[async_trait]
        impl ToolExecutor for ConcurrencyTrackingExecutor {
            fn definitions(&self) -> Vec<ToolDefinition> {
                vec![
                    ToolDefinition {
                        name: "write_file".into(),
                        description: "Write".into(),
                        parameters: serde_json::json!({ "type": "object" }),
                    },
                    ToolDefinition {
                        name: "edit_file".into(),
                        description: "Edit".into(),
                        parameters: serde_json::json!({ "type": "object" }),
                    },
                ]
            }

            async fn execute(&self, call: &ToolCall) -> ToolOutput {
                let current = self.active.fetch_add(1, Ordering::SeqCst) + 1;
                self.max_active.fetch_max(current, Ordering::SeqCst);
                tokio::time::sleep(std::time::Duration::from_millis(30)).await;
                self.active.fetch_sub(1, Ordering::SeqCst);
                ToolOutput {
                    content: format!("seq:{}", call.id),
                    is_error: false,
                }
            }
        }

        let seq_provider = Arc::new(ScriptedProvider::new(
            "scripted/sequential-writes",
            vec![
                vec![
                    StreamEvent::ToolCallDelta(ToolCallDelta {
                        index: 0,
                        id: Some("s1".into()),
                        name: Some("write_file".into()),
                        arguments_delta: Some(r#"{"path":"same.rs","content":"1"}"#.into()),
                    }),
                    StreamEvent::ToolCallDelta(ToolCallDelta {
                        index: 1,
                        id: Some("s2".into()),
                        name: Some("edit_file".into()),
                        arguments_delta: Some(r#"{"path":"./same.rs"}"#.into()),
                    }),
                    StreamEvent::FinishReason(FinishReason::ToolCalls),
                    StreamEvent::Done,
                ],
                vec![StreamEvent::TextDelta("done".into()), StreamEvent::Done],
            ],
        ));
        let seq_tools = Arc::new(ConcurrencyTrackingExecutor {
            active: AtomicUsize::new(0),
            max_active: AtomicUsize::new(0),
        });

        let mut seq_handle = spawn_agent_with_policy(
            seq_provider,
            seq_tools.clone(),
            AgentBudget::default(),
            PermissionPolicy::allow_all(),
        );
        seq_handle
            .cmd_tx
            .send(UserCommand::SubmitPrompt("write same".into()))
            .await
            .unwrap();

        let mut seq_finished = Vec::new();
        while let Some(ev) = seq_handle.event_rx.recv().await {
            match ev {
                AgentEvent::ToolCallFinished { id, output, .. } => seq_finished.push((id, output)),
                AgentEvent::TurnFinished => break,
                _ => {}
            }
        }

        assert_eq!(seq_tools.max_active.load(Ordering::SeqCst), 1);
        assert_eq!(
            seq_finished,
            vec![
                ("s1".into(), "seq:s1".into()),
                ("s2".into(), "seq:s2".into()),
            ]
        );

        seq_handle.cmd_tx.send(UserCommand::Quit).await.unwrap();
        seq_handle.task.await.unwrap();
    }
}
