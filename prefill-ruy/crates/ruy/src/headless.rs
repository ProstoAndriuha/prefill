use std::collections::HashMap;
use std::io::{self, Write};
use std::sync::Arc;
use std::sync::atomic::{AtomicU8, Ordering};

use serde::{Deserialize, Serialize};
use tokio::sync::mpsc;

use crate::cli::CliArgs;
use crate::config::Config;
use crate::config_store::load_env_map;
use crate::engine::permissions::PermissionMode;
use crate::engine::prompt::build_system_prompt;
use crate::engine::state::{AgentEvent, RunSummary, UserCommand};
use crate::engine::{AgentEngine, EngineConfig};
use crate::error::RuyError;
use crate::image::load_image_block;
use crate::instructions::load_project_instructions;
use crate::pricing::{context_limit_for, estimate_cost_usd};
use crate::provider::Provider;
use crate::session::{SessionRecord, SessionStore, latest_session_path, resolve_resume_path};
use crate::skills::SkillRegistry;
use crate::tools::ToolRunner;
use crate::tools::sandbox::WorkspaceRoot;
use crate::tools::web::WebSearchConfig;
use crate::types::{ContentBlock, TokenUsage};

mod runner;
#[cfg(test)]
#[path = "headless_tests.rs"]
mod tests;
pub use runner::*;
mod execution;
pub use execution::*;
