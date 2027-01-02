use super::*;

pub(super) const MAX_TABS: usize = 9;

/// Lightweight status badge rendered in the TUI tab bar.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TabBadge {
    pub index: usize,
    pub title: String,
    pub active: bool,
    pub busy: bool,
    pub needs_approval: bool,
}

/// One independent concurrent tab with its own `AgentEngine` task and `AppState`.
pub struct TabContext {
    pub title: String,
    pub custom_title: bool,
    pub session_path: Option<PathBuf>,
    pub app: AppState,
    pub cmd_tx: mpsc::Sender<UserCommand>,
    pub event_rx: mpsc::Receiver<AgentEvent>,
    pub engine_task: JoinHandle<()>,
}

/// Shared environment needed to spawn new concurrent tabs on demand.
pub struct TabSpawnSpec {
    pub args: CliArgs,
    pub config: Option<Config>,
    pub cwd: PathBuf,
    pub workspace_name: String,
    pub workspace_files: Vec<String>,
    pub env_map: HashMap<String, String>,
    pub skills: SkillRegistry,
    pub permission_mode: PermissionMode,
    pub sandbox_bash: bool,
}

/// Manages 1..=9 concurrent tabs, polling all background engines every tick.
pub struct TabManager {
    pub tabs: Vec<TabContext>,
    pub active: usize,
    pub(in super::super) next_num: usize,
    pub(in super::super) spec: TabSpawnSpec,
}
