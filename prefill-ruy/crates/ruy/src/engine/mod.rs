pub mod budget;
pub mod compact_llm;
pub mod compaction;
pub mod diff_preview;
mod loop_ctl;
pub mod permissions;
pub mod policy;
pub mod prompt;
pub mod rewind;
pub mod state;
mod tool_exec;
mod turn;

use std::collections::VecDeque;
use std::path::Path;
use std::time::Instant;

use tokio::sync::mpsc;

use self::budget::{LoopDetector, TurnBudget};
use self::permissions::SessionAllowlist;
use self::rewind::CheckpointStore;
pub use self::state::EngineConfig;
use self::state::{AgentEvent, AgentState, RunSummary, UserCommand};
use self::tool_exec::{ToolExecCtx, resolve_and_run_tools};
use self::turn::{
    StreamTurnOutcome, TurnControl, consume_steers, drain_steers, emit_state, extract_text,
    extract_tool_calls, stop_reason_label, stream_turn,
};
use crate::error::RuyError;
use crate::metrics::{RunMetrics, TurnMetrics};
use crate::provider::{ChatRequest, Provider};
use crate::session::SessionStore;
use crate::tools::{ToolDefinition, ToolRunner, tool_definitions_for};
use crate::types::{ContentBlock, Message, Role};

mod agent_loop;
#[cfg(test)]
mod steer_tests;
#[cfg(test)]
mod tests;
pub use agent_loop::*;
