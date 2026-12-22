use std::fmt;
use std::sync::Arc;

use crate::ai::{LlmProvider, Message, ProviderKind, ReasoningEffort};
use crate::core::permissions::{PermissionDecision, RiskLevel};
use crate::session::ReplayStep;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AgentState {
    Idle,
    Streaming,
    AwaitingApproval,
    ExecutingTools,
    Cancelled,
    Error,
}

#[derive(Clone)]
pub enum UserCommand {
    /// Submit a new user prompt to the agent.
    SubmitPrompt(String),
    /// Respond to a pending tool-call approval prompt.
    ApprovalResponse {
        id: String,
        decision: PermissionDecision,
    },
    /// Cancel the currently running turn.
    Cancel,
    /// Clear conversation history while preserving the initial system prompt.
    ClearHistory,
    /// Compact older conversation history into a summary message.
    Compact,
    /// Load and resume an existing persisted session by ID.
    ResumeSession { session_id: String },
    /// Rewind the active session by `steps_back` user turns to create a new branch.
    Rewind { steps_back: usize },
    /// Emit a step-by-step replay trace for the active session branch.
    Replay,
    /// Hot-swap the active LLM provider.
    SetProvider(Arc<dyn LlmProvider>),
    /// Shut down the agent loop cleanly.
    Quit,
}

impl fmt::Debug for UserCommand {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::SubmitPrompt(prompt) => f.debug_tuple("SubmitPrompt").field(prompt).finish(),
            Self::ApprovalResponse { id, decision } => f
                .debug_struct("ApprovalResponse")
                .field("id", id)
                .field("decision", decision)
                .finish(),
            Self::Cancel => f.write_str("Cancel"),
            Self::ClearHistory => f.write_str("ClearHistory"),
            Self::Compact => f.write_str("Compact"),
            Self::ResumeSession { session_id } => f
                .debug_struct("ResumeSession")
                .field("session_id", session_id)
                .finish(),
            Self::Rewind { steps_back } => f
                .debug_struct("Rewind")
                .field("steps_back", steps_back)
                .finish(),
            Self::Replay => f.write_str("Replay"),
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
    /// An incremental chunk of assistant reasoning/thinking text.
    ReasoningDelta(String),
    /// An incremental chunk of assistant text.
    TextDelta(String),
    /// Approval is required before executing a tool call.
    ApprovalRequested {
        id: String,
        tool_name: String,
        arguments: String,
        risk: RiskLevel,
    },
    /// A tool call execution is starting.
    ToolCallStarted {
        id: String,
        name: String,
        arguments: String,
    },
    /// An incremental chunk of live output from a running tool call.
    ToolOutputDelta {
        id: String,
        chunk: String,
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
        cached_tokens: Option<u64>,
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
    ProviderChanged {
        model: String,
        is_mock: bool,
        provider_kind: ProviderKind,
        reasoning_effort: ReasoningEffort,
    },
    /// Estimated context window usage emitted on startup, after turns, compaction, clear, and provider swaps.
    ContextUsage {
        estimated_tokens: u64,
        context_window: u64,
    },
    /// Older conversation history was compacted into a summary message.
    Compacted {
        before_messages: usize,
        after_messages: usize,
        before_tokens: u64,
        after_tokens: u64,
    },
    /// A persisted session (or rewound branch) was loaded into the engine.
    SessionLoaded {
        session_id: String,
        messages: Vec<Message>,
        node_count: usize,
    },
    /// Step-by-step replay trace for the active session branch.
    ReplayTrace {
        session_id: String,
        steps: Vec<ReplayStep>,
    },
    /// Conversation history was cleared.
    HistoryCleared,
    /// The current turn completed normally.
    TurnFinished,
    /// The current turn was cancelled by the user.
    Cancelled,
    /// A non-fatal error occurred.
    Error(String),
}
