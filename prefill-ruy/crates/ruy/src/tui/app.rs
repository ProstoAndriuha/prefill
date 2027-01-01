use std::cell::{Cell, RefCell};
use std::collections::VecDeque;
use std::path::PathBuf;
use std::time::Instant;

use crate::engine::permissions::{PermissionMode, RiskLevel};
use crate::engine::state::{AgentState, UserCommand};
use crate::pricing::context_limit_for;
use crate::session::append_prompt_history;
use crate::skills::SkillRegistry;
use crate::tui::mouse::HitMap;
use crate::tui::setup::ActiveModal;
use crate::tui::tabs::TabBadge;
use crate::types::{ReasoningEffort, TokenUsage};

mod state;
#[cfg(test)]
#[path = "app_tests.rs"]
mod tests;
pub use state::*;
mod actions;
