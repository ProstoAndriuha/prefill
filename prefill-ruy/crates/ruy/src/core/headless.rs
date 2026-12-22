use std::io::{self, Write};
use std::sync::Arc;
use std::time::Instant;

use anyhow::Result;
use serde::{Deserialize, Serialize};

use crate::ai::LlmProvider;
use crate::core::budget::AgentBudget;
use crate::core::engine::{spawn_agent_with_options, AgentOptions};
use crate::core::events::{AgentEvent, AgentState, UserCommand};
use crate::core::permissions::PermissionDecision;
use crate::core::tool_executor::ToolExecutor;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HeadlessRunResult {
    pub final_text: String,
    pub tool_calls: Vec<String>,
    pub tool_errors: usize,
    pub ttft_ms: Option<u64>,
    pub prompt_tokens: u64,
    pub completion_tokens: u64,
    pub cached_tokens: u64,
    pub turns: usize,
    pub cost_usd: f64,
    pub duration_ms: u64,
    pub error: Option<String>,
}

/// Runs a single prompt headlessly through the agent engine and returns structured results.
pub async fn run_headless_prompt(
    prompt: String,
    provider: Arc<dyn LlmProvider>,
    tools: Arc<dyn ToolExecutor>,
    options: AgentOptions,
    stream_to_stdout: bool,
) -> Result<HeadlessRunResult> {
    let started = Instant::now();
    let mut handle = spawn_agent_with_options(provider, tools, AgentBudget::default(), options);

    handle
        .cmd_tx
        .send(UserCommand::SubmitPrompt(prompt))
        .await?;

    let mut final_text = String::new();
    let mut tool_calls = Vec::new();
    let mut tool_errors = 0usize;
    let mut ttft_ms: Option<u64> = None;
    let mut prompt_tokens = 0u64;
    let mut completion_tokens = 0u64;
    let mut cached_tokens = 0u64;
    let mut turns = 0usize;
    let mut cost_usd = 0.0_f64;
    let mut error: Option<String> = None;

    let mut stdout = io::stdout();
    let mut terminated_by_signal = false;

    #[cfg(unix)]
    let mut sigterm =
        tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).ok();

    let sigterm_wait = async {
        #[cfg(unix)]
        {
            if let Some(ref mut s) = sigterm {
                s.recv().await;
            } else {
                std::future::pending::<()>().await;
            }
        }
        #[cfg(not(unix))]
        {
            std::future::pending::<()>().await;
        }
    };
    tokio::pin!(sigterm_wait);

    let ctrl_c_wait = async {
        if tokio::signal::ctrl_c().await.is_err() {
            std::future::pending::<()>().await;
        }
    };
    tokio::pin!(ctrl_c_wait);

    loop {
        let event = tokio::select! {
            biased;

            _ = &mut sigterm_wait => {
                terminated_by_signal = true;
                break;
            }
            _ = &mut ctrl_c_wait => {
                terminated_by_signal = true;
                break;
            }
            maybe_event = handle.event_rx.recv() => {
                match maybe_event {
                    Some(event) => event,
                    None => break,
                }
            }
        };

        match event {
            AgentEvent::TextDelta(chunk) => {
                if stream_to_stdout {
                    let _ = stdout.write_all(chunk.as_bytes());
                    let _ = stdout.flush();
                }
                final_text.push_str(&chunk);
            }
            AgentEvent::ToolCallStarted {
                name, arguments, ..
            } => {
                tool_calls.push(name.clone());
                if stream_to_stdout {
                    eprintln!("[tool] {name} {}", summarize_for_stderr(&arguments, 160));
                }
            }
            AgentEvent::ToolCallFinished {
                name,
                output,
                is_error,
                ..
            } => {
                if is_error {
                    tool_errors += 1;
                }
                if stream_to_stdout {
                    let status = if is_error { "error" } else { "ok" };
                    eprintln!("[tool:{status}] {name} ({} chars)", output.len());
                }
            }
            AgentEvent::ApprovalRequested { id, .. } => {
                // Prevent deadlocks if a caller runs headless without allow_all().
                let _ = handle
                    .cmd_tx
                    .send(UserCommand::ApprovalResponse {
                        id,
                        decision: PermissionDecision::Deny,
                    })
                    .await;
            }
            AgentEvent::TurnMetrics {
                ttft_ms: step_ttft,
                prompt_tokens: step_prompt,
                completion_tokens: step_completion,
                cached_tokens: step_cached,
            } => {
                if ttft_ms.is_none() {
                    ttft_ms = step_ttft;
                }
                prompt_tokens += step_prompt.unwrap_or(0);
                completion_tokens += step_completion.unwrap_or(0);
                cached_tokens += step_cached.unwrap_or(0);
                turns += 1;
            }
            AgentEvent::CostUpdated { cost_usd: cost, .. } => {
                if let Some(c) = cost {
                    cost_usd += c;
                }
            }
            AgentEvent::BudgetExceeded(reason) | AgentEvent::LoopDetected(reason) => {
                if error.is_none() {
                    error = Some(reason);
                }
            }
            AgentEvent::Error(msg) => {
                error = Some(msg);
            }
            AgentEvent::StateChanged(AgentState::Error) => {
                if error.is_none() {
                    error = Some("Agent entered error state".into());
                }
                break;
            }
            AgentEvent::TurnFinished => {
                break;
            }
            AgentEvent::Cancelled => {
                if error.is_none() {
                    error = Some("Cancelled".into());
                }
                break;
            }
            AgentEvent::TurnStarted
            | AgentEvent::StateChanged(_)
            | AgentEvent::ReasoningDelta(_)
            | AgentEvent::ToolOutputDelta { .. }
            | AgentEvent::ProviderChanged { .. }
            | AgentEvent::ContextUsage { .. }
            | AgentEvent::Compacted { .. }
            | AgentEvent::SessionLoaded { .. }
            | AgentEvent::ReplayTrace { .. }
            | AgentEvent::HistoryCleared => {}
        }
    }

    if stream_to_stdout && !final_text.is_empty() && !final_text.ends_with('\n') {
        let _ = writeln!(stdout);
        let _ = stdout.flush();
    }

    if terminated_by_signal {
        error = Some("terminated by signal".into());
        // Drop event_rx so the engine cannot block while emitting events during shutdown.
        drop(handle.event_rx);
        let _ = handle.cmd_tx.try_send(UserCommand::Cancel);
        let _ = handle.cmd_tx.try_send(UserCommand::Quit);
        if tokio::time::timeout(std::time::Duration::from_millis(250), &mut handle.task)
            .await
            .is_err()
        {
            handle.task.abort();
        }
    } else {
        let _ = handle.cmd_tx.send(UserCommand::Quit).await;
        let _ = handle.task.await;
    }

    Ok(HeadlessRunResult {
        final_text,
        tool_calls,
        tool_errors,
        ttft_ms,
        prompt_tokens,
        completion_tokens,
        cached_tokens,
        turns,
        cost_usd,
        duration_ms: started.elapsed().as_millis() as u64,
        error,
    })
}

fn summarize_for_stderr(text: &str, max_chars: usize) -> String {
    let single_line = text.replace(['\r', '\n'], " ");
    let mut chars = single_line.chars();
    let collected: String = chars.by_ref().take(max_chars).collect();
    if chars.next().is_some() {
        format!("{collected}...")
    } else {
        collected
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::{
        FinishReason, Message, MockProvider, StreamEvent, TokenUsage, ToolCall, ToolCallDelta,
        ToolDefinition,
    };
    use crate::core::permissions::PermissionPolicy;
    use crate::core::tool_executor::{NoopToolExecutor, ToolOutput};
    use crate::telemetry::TelemetrySink;
    use async_trait::async_trait;
    use futures::stream;
    use std::collections::VecDeque;
    use std::sync::Mutex;
    use std::time::Duration;

    struct ScriptedProvider {
        steps: Mutex<VecDeque<Vec<StreamEvent>>>,
    }

    #[async_trait]
    impl LlmProvider for ScriptedProvider {
        fn model(&self) -> &str {
            "scripted/test"
        }

        async fn stream_chat(
            &self,
            _messages: Vec<Message>,
            _tools: &[ToolDefinition],
        ) -> Result<crate::ai::EventStream> {
            let events = self
                .steps
                .lock()
                .unwrap()
                .pop_front()
                .expect("unexpected extra LLM call");
            Ok(Box::pin(stream::iter(events.into_iter().map(Ok))))
        }
    }

    struct MockToolExecutor;

    #[async_trait]
    impl ToolExecutor for MockToolExecutor {
        fn definitions(&self) -> Vec<ToolDefinition> {
            vec![ToolDefinition {
                name: "echo".into(),
                description: "Echo input".into(),
                parameters: serde_json::json!({
                    "type": "object",
                    "properties": { "text": { "type": "string" } },
                }),
            }]
        }

        async fn execute(&self, call: &ToolCall) -> ToolOutput {
            ToolOutput {
                content: format!("ran {} with {}", call.name, call.arguments),
                is_error: false,
            }
        }
    }

    #[tokio::test]
    async fn headless_mock_prompt_run() {
        let telemetry = Arc::new(TelemetrySink::in_memory());
        let provider = Arc::new(MockProvider::new("mock/headless", Duration::ZERO));
        let options = AgentOptions {
            policy: PermissionPolicy::allow_all(),
            telemetry: Some(Arc::clone(&telemetry)),
            ..AgentOptions::default()
        };

        let result = run_headless_prompt(
            "hello world".into(),
            provider,
            Arc::new(NoopToolExecutor),
            options,
            false,
        )
        .await
        .unwrap();

        assert_eq!(
            result.final_text,
            "Mock ruy streaming response to: hello world"
        );
        assert!(result.tool_calls.is_empty());
        assert_eq!(result.tool_errors, 0);
        assert!(result.ttft_ms.is_some());
        assert_eq!(result.prompt_tokens, 2);
        assert_eq!(result.completion_tokens, 7);
        assert!(result.error.is_none());

        let summary = telemetry.summary();
        assert_eq!(summary.total_turns, 1);
        assert_eq!(summary.tool_calls, 0);
        assert_eq!(summary.errors, 0);
    }

    #[tokio::test]
    async fn headless_tool_calling_run() {
        let telemetry = Arc::new(TelemetrySink::in_memory());
        let provider = Arc::new(ScriptedProvider {
            steps: Mutex::new(VecDeque::from([
                vec![
                    StreamEvent::ToolCallDelta(ToolCallDelta {
                        index: 0,
                        id: Some("call_1".into()),
                        name: Some("echo".into()),
                        arguments_delta: Some(r#"{"text":"ping"}"#.into()),
                    }),
                    StreamEvent::FinishReason(FinishReason::ToolCalls),
                    StreamEvent::Usage(TokenUsage {
                        prompt_tokens: 12,
                        completion_tokens: 8,
                        total_tokens: 20,
                        cached_tokens: 4,
                    }),
                    StreamEvent::Done,
                ],
                vec![
                    StreamEvent::TextDelta("done!".into()),
                    StreamEvent::Usage(TokenUsage {
                        prompt_tokens: 20,
                        completion_tokens: 2,
                        total_tokens: 22,
                        cached_tokens: 10,
                    }),
                    StreamEvent::Done,
                ],
            ])),
        });

        let options = AgentOptions {
            policy: PermissionPolicy::allow_all(),
            telemetry: Some(Arc::clone(&telemetry)),
            ..AgentOptions::default()
        };

        let result = run_headless_prompt(
            "run echo".into(),
            provider,
            Arc::new(MockToolExecutor),
            options,
            false,
        )
        .await
        .unwrap();

        assert_eq!(result.final_text, "done!");
        assert_eq!(result.tool_calls, vec!["echo".to_string()]);
        assert_eq!(result.tool_errors, 0);
        assert_eq!(result.prompt_tokens, 32);
        assert_eq!(result.completion_tokens, 10);
        assert_eq!(result.cached_tokens, 14);
        assert_eq!(result.turns, 2);
        assert!(result.error.is_none());

        let summary = telemetry.summary();
        assert_eq!(summary.total_turns, 2);
        assert_eq!(summary.tool_calls, 1);
        assert_eq!(summary.tool_errors, 0);
    }
}
