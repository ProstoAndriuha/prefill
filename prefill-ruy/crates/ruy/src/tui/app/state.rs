use super::*;

pub(super) const MOUSE_SCROLL_STEP: u16 = 3;

pub(super) const TOAST_TICKS: u64 = 40;

/// Single rendered entry in the TUI conversation feed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FeedItem {
    User(String),
    Steer(String),
    Assistant(String),
    Thinking(String),
    Tool {
        id: String,
        name: String,
        done: bool,
        is_error: bool,
        preview: String,
        started_at: Option<Instant>,
        duration_ms: Option<u64>,
    },
    System(String),
}

/// Interactive tool approval request waiting for `[y]` / `[n]` / `[Esc]`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PendingApproval {
    pub id: String,
    pub name: String,
    pub risk: RiskLevel,
    pub preview: String,
}

/// Action returned to the outer event loop from `AppState::handle_key`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UiAction {
    None,
    Send(UserCommand),
    Copy(String),
    NewTab,
    CloseTab,
    CloseTabAt(usize),
    RenameTab(usize, String),
    SwitchTab(usize),
    NextTab,
    PrevTab,
    Quit,
}

/// Pure, TTY-free UI state for the interactive TUI.
pub struct AppState {
    pub provider: String,
    pub model: String,
    pub web_provider: Option<String>,
    pub workspace_name: String,
    pub workspace_root: PathBuf,
    pub workspace_files: Vec<String>,
    pub file_selected: usize,
    pub tab_badges: Vec<TabBadge>,
    pub skills: SkillRegistry,
    pub permission_mode: PermissionMode,
    pub reasoning: ReasoningEffort,
    pub agent_state: AgentState,
    pub feed: Vec<FeedItem>,
    pub streaming_text: String,
    pub streaming_thinking: String,
    pub pending_approval: Option<PendingApproval>,
    pub modal: Option<ActiveModal>,
    pub configured: bool,
    pub input: String,
    pub cursor: usize,
    pub history: Vec<String>,
    pub history_idx: Option<usize>,
    pub queue: VecDeque<String>,
    pub pending_steers: usize,
    pub show_thinking: bool,
    pub show_all_tools: bool,
    pub cmd_selected: usize,
    pub scroll_offset: u16,
    pub max_scroll: Cell<u16>,
    pub hit_map: RefCell<HitMap>,
    pub last_tab_click: Option<(usize, Instant)>,
    pub needs_clear: bool,
    pub auto_scroll: bool,
    pub total_usage: TokenUsage,
    pub context_limit: usize,
    pub tool_calls: u32,
    pub tool_errors: u32,
    pub tick: u64,
    pub run_started_at: Option<Instant>,
    pub last_run_cancelled: bool,
    pub toast: Option<(String, u64)>,
    pub(in super::super) saw_turn_metrics: bool,
}
