pub mod budget;
pub mod compaction;
pub mod engine;
pub mod events;
pub mod headless;
pub mod permissions;
pub mod tool_executor;

pub use budget::{AgentBudget, BudgetTracker, LoopDetector};
pub use compaction::{
    compact_history, context_window_for_model, estimate_history_tokens, estimate_message_tokens,
    estimate_tokens_str, CompactionConfig, CompactionHook, CompactionSummary,
};
pub use engine::{
    spawn_agent, spawn_agent_with_config, spawn_agent_with_options, spawn_agent_with_policy,
    AgentHandle, AgentOptions,
};
pub use events::{AgentEvent, AgentState, UserCommand};
pub use headless::{run_headless_prompt, HeadlessRunResult};
pub use permissions::{classify_tool_call, PermissionDecision, PermissionPolicy, RiskLevel};
pub use tool_executor::{NoopToolExecutor, ToolExecutor, ToolOutput};
