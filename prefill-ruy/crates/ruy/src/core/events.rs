use std::fmt;
use std::sync::Arc;

use crate::ai::LlmProvider;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AgentState {
    Idle,
    Streaming,
    ExecutingTools,
    Cancelled,
    Error,
}

#[derive(Clone)]
pub enum UserCommand {
    /// Submit a new user prompt to the agent.
    SubmitPrompt(String),
    /// Cancel the currently running turn.
    Cancel,
    /// Hot-swap the active LLM provider.
    SetProvider(Arc<dyn LlmProvider>),
    /// Shut down the agent loop cleanly.
    Quit,
}

impl fmt::Debug for UserCommand {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::SubmitPrompt(prompt) => f.debug_tuple("SubmitPrompt").field(prompt).finish(),
            Self::Cancel => f.write_str("Cancel"),
            Self::SetProvider(provider) => f
                .debug_struct("SetProvider")
                .field("model", &provider.model())
                .field("is_mock", &provider.is_mock())
                .finish(),
            Self::Quit => f.write_str("Quit"),
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum AgentEvent {
    /// A new agent turn has started.
    TurnStarted,
    /// Explicit state-machine transition notification.
    StateChanged(AgentState),
    /// An incremental chunk of assistant text.
    TextDelta(String),
    /// A tool call execution is starting.
    ToolCallStarted {
        id: String,
        name: String,
        arguments: String,
    },
    /// A tool call execution finished.
    ToolCallFinished {
        id: String,
        name: String,
        output: String,
        is_error: bool,
    },
    /// Per-turn latency and token usage emitted when a turn completes.
    TurnMetrics {
        ttft_ms: Option<u64>,
        prompt_tokens: Option<u64>,
        completion_tokens: Option<u64>,
    },
    /// Asynchronously fetched generation cost/token stats.
    CostUpdated {
        cost_usd: Option<f64>,
        prompt_tokens: Option<u64>,
        completion_tokens: Option<u64>,
    },
    /// Agent stopped because a configured budget was exceeded.
    BudgetExceeded(String),
    /// Agent stopped because a tool-call loop was detected.
    LoopDetected(String),
    /// The active LLM provider was swapped live.
    ProviderChanged { model: String, is_mock: bool },
    /// The current turn completed normally.
    TurnFinished,
    /// The current turn was cancelled by the user.
    Cancelled,
    /// A non-fatal error occurred.
    Error(String),
}
