use std::collections::HashMap;
use std::path::PathBuf;

use tokio::runtime::Runtime;
use tokio::sync::mpsc;
use tokio::task::JoinHandle;

use crate::cli::CliArgs;
use crate::config::Config;
use crate::engine::permissions::PermissionMode;
use crate::engine::prompt::build_system_prompt;
use crate::engine::state::{AgentEvent, UserCommand};
use crate::engine::{AgentEngine, EngineConfig};
use crate::error::RuyError;
use crate::instructions::load_project_instructions;
use crate::pricing::context_limit_for;
use crate::provider::Provider;
use crate::session::{SessionRecord, SessionStore, load_prompt_history, new_auto_session_path};
use crate::skills::SkillRegistry;
use crate::tools::ToolRunner;
use crate::tools::sandbox::WorkspaceRoot;
use crate::tools::web::WebSearchConfig;
use crate::tui::app::{AppState, FeedItem};
use crate::tui::setup_filters::restore_feed_from_messages;
use crate::types::Message;
mod types;
pub use types::*;
mod manager;
