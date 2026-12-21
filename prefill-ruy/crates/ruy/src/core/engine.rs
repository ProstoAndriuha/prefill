use std::sync::{Arc, Mutex};
use std::time::Instant;

use futures::StreamExt;
use tokio::sync::mpsc;
use tokio::task::JoinHandle;

use crate::ai::{ChatRole, LlmProvider, Message, StreamEvent, TokenUsage, ToolCallAssembler};
use crate::core::budget::{AgentBudget, BudgetTracker, LoopDetector};
use crate::core::compaction::{
    compact_history, estimate_history_tokens, CompactionConfig, CompactionHook,
};
use crate::core::events::{AgentEvent, AgentState, UserCommand};
use crate::core::permissions::{classify_tool_call, PermissionDecision, PermissionPolicy};
use crate::core::tool_executor::ToolExecutor;

const CHANNEL_CAPACITY: usize = 256;
const CODING_AGENT_SYSTEM_PROMPT: &str = "\
You are ruy, a concise, accurate coding agent operating inside a local workspace sandbox. \
Use the available tools (read_file, edit_file, bash, search, list_dir) to inspect files before making changes, \
perform minimal exact edits with edit_file, and verify changes with tests or checks via bash when appropriate.";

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

/// Spawns the background agent loop on the Tokio runtime with explicit permission and compaction settings.
pub fn spawn_agent_with_config(
    provider: Arc<dyn LlmProvider>,
    tools: Arc<dyn ToolExecutor>,
    budget: AgentBudget,
    policy: PermissionPolicy,
    compaction_config: CompactionConfig,
    compaction_hook: Option<Arc<dyn CompactionHook>>,
) -> AgentHandle {
    let (cmd_tx, cmd_rx) = mpsc::channel(CHANNEL_CAPACITY);
    let (event_tx, event_rx) = mpsc::channel(CHANNEL_CAPACITY);

    let task = tokio::spawn(run_loop(
        provider,
        tools,
        budget,
        policy,
        compaction_config,
        compaction_hook,
        cmd_rx,
        event_tx,
    ));

    AgentHandle {
        cmd_tx,
        event_rx,
        task,
    }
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

#[allow(clippy::too_many_arguments)]
async fn run_loop(
    mut provider: Arc<dyn LlmProvider>,
    tools: Arc<dyn ToolExecutor>,
    budget: AgentBudget,
    mut policy: PermissionPolicy,
    compaction_config: CompactionConfig,
    compaction_hook: Option<Arc<dyn CompactionHook>>,
    mut cmd_rx: mpsc::Receiver<UserCommand>,
    event_tx: mpsc::Sender<AgentEvent>,
) {
    let mut history: Vec<Message> = Vec::new();
    if !tools.definitions().is_empty() {
        history.push(Message::system(CODING_AGENT_SYSTEM_PROMPT));
    }
    let async_cost_usd = Arc::new(Mutex::new(0.0_f64));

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
                    &async_cost_usd,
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
                        let _ = event_tx
                            .send(AgentEvent::Error(format!("Compaction failed: {err}")))
                            .await;
                    }
                }
            }
            UserCommand::SetProvider(new_provider) => {
                let model = new_provider.model().to_string();
                let is_mock = new_provider.is_mock();
                provider = new_provider;
                let _ = event_tx
                    .send(AgentEvent::ProviderChanged { model, is_mock })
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
    async_cost_usd: &Arc<Mutex<f64>>,
    history: &mut Vec<Message>,
    prompt: String,
    cmd_rx: &mut mpsc::Receiver<UserCommand>,
    event_tx: &mpsc::Sender<AgentEvent>,
) -> bool {
    if event_tx.send(AgentEvent::TurnStarted).await.is_err() {
        return true;
    }

    let mut turn_start_len = history.len();
    history.push(Message::user(prompt));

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
                            history.truncate(turn_start_len);
                            emit_context_usage(event_tx, history, compaction_config, provider)
                                .await;
                            let _ = event_tx.send(AgentEvent::Error(err.to_string())).await;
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
                            history.truncate(turn_start_len);
                            emit_context_usage(event_tx, history, compaction_config, provider)
                                .await;
                            let _ = event_tx.send(AgentEvent::Error(err.to_string())).await;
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

        let usage_exceeded = usage
            .and_then(|u| tracker.record_usage(u.prompt_tokens, u.completion_tokens).err());

        let _ = event_tx
            .send(AgentEvent::TurnMetrics {
                ttft_ms,
                prompt_tokens: usage.map(|u| u.prompt_tokens),
                completion_tokens: usage.map(|u| u.completion_tokens),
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
                history.push(Message::assistant(assistant_reply));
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
                history.truncate(turn_start_len);
                emit_context_usage(event_tx, history, compaction_config, provider).await;
                let _ = event_tx.send(AgentEvent::Error(err.to_string())).await;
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
        history.push(Message::assistant_with_tool_calls(
            content,
            tool_calls.clone(),
        ));

        let mut in_executing_state = false;

        for call in tool_calls {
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
                    history.push(Message::tool_result(
                        call.id,
                        call.name,
                        "Tool execution denied by user.".into(),
                    ));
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

            let output = {
                let exec_fut = tools.execute(&call);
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
                                | Some(UserCommand::SetProvider(_)) => {
                                    let _ = event_tx
                                        .send(AgentEvent::Error("Agent is busy; cancel first.".into()))
                                        .await;
                                }
                                Some(UserCommand::ApprovalResponse { .. }) => {}
                            }
                        }

                        result = &mut exec_fut => break result,
                    }
                }
            };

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

            history.push(Message::tool_result(call.id, call.name, output.content));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::{FinishReason, MockProvider, ToolCall, ToolCallDelta, ToolDefinition};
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
}
