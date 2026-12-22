use std::cell::{Cell, RefCell};
use std::time::{Duration, Instant};

use ratatui::layout::{Alignment, Constraint, Direction, Layout, Position, Rect};
use ratatui::style::{Color, Modifier, Style};
use ratatui::text::{Line, Span};
use ratatui::widgets::{
    Block, BorderType, Borders, Clear, Padding, Paragraph, Scrollbar, ScrollbarOrientation,
    ScrollbarState, Wrap,
};
use ratatui::Frame;

use crate::ai::{model_supports_reasoning, ChatRole, ProviderKind, ReasoningEffort};
use crate::core::{
    context_window_for_model, AgentEvent, AgentState, PermissionDecision, RiskLevel,
};
use crate::session::SessionSummary;
use crate::tui::commands::{self, SlashCommandSpec};
use crate::tui::markdown;

const SPINNER_FRAMES: &[&str] = &["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

const HEADER_BG: Color = Color::Indexed(235);
const SELECTED_BG: Color = Color::Indexed(236);
const POPUP_BG: Color = Color::Indexed(234);
const BORDER_MUTED: Color = Color::Indexed(240);
const MUTED_FG: Color = Color::Indexed(245);
const SYS_FG: Color = Color::Indexed(246);
const DIVIDER_FG: Color = Color::Indexed(241);
const DIFF_ADD_BG: Color = Color::Indexed(22);
const DIFF_DEL_BG: Color = Color::Indexed(52);
const SELECTION_BG: Color = Color::Indexed(25);
const COPY_TOAST_DURATION: Duration = Duration::from_millis(2500);
const MAX_EXPANDED_TOOL_LINES: usize = 40;
const MAX_LIVE_THINKING_LINES: usize = 4;
const MAX_LIVE_TOOL_OUTPUT_BYTES: usize = 16 * 1024;
const MAX_LIVE_TOOL_OUTPUT_LINES: usize = 6;
const PROGRESS_TRACK_WIDTH: usize = 18;
const PROGRESS_BAR_WIDTH: usize = 4;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TextSelection {
    pub start: (u16, u16),
    pub end: (u16, u16),
}

impl TextSelection {
    pub fn normalized(&self) -> ((u16, u16), (u16, u16)) {
        if (self.start.1, self.start.0) <= (self.end.1, self.end.0) {
            (self.start, self.end)
        } else {
            (self.end, self.start)
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PendingApproval {
    pub id: String,
    pub tool_name: String,
    pub arguments: String,
    pub risk: RiskLevel,
    pub selected: usize,
}

impl PendingApproval {
    pub fn allow_session_enabled(&self) -> bool {
        self.risk != RiskLevel::Dangerous
    }

    pub fn decision_for_selected(&self) -> Option<PermissionDecision> {
        match self.selected {
            0 => Some(PermissionDecision::AllowOnce),
            1 if self.allow_session_enabled() => Some(PermissionDecision::AllowSession),
            2 => Some(PermissionDecision::Deny),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Role {
    User,
    Assistant,
    Thinking,
    System,
    Tool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ThinkingBlock {
    pub content: String,
    pub elapsed_ms: Option<u64>,
    pub started_at: Option<Instant>,
    pub collapsed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ToolCard {
    pub id: String,
    pub name: String,
    pub arguments: String,
    pub live_output: String,
    pub output: Option<String>,
    pub is_error: bool,
    pub collapsed: bool,
}

#[derive(Debug, Clone)]
pub struct ChatMessage {
    pub role: Role,
    pub content: String,
    pub tool: Option<ToolCard>,
    pub thinking: Option<ThinkingBlock>,
}

impl ChatMessage {
    pub fn new(role: Role, content: impl Into<String>) -> Self {
        Self {
            role,
            content: content.into(),
            tool: None,
            thinking: None,
        }
    }

    pub fn tool_card(card: ToolCard) -> Self {
        Self {
            role: Role::Tool,
            content: String::new(),
            tool: Some(card),
            thinking: None,
        }
    }

    pub fn thinking_block() -> Self {
        Self {
            role: Role::Thinking,
            content: String::new(),
            tool: None,
            thinking: Some(ThinkingBlock {
                content: String::new(),
                elapsed_ms: None,
                started_at: Some(Instant::now()),
                collapsed: false,
            }),
        }
    }
}

/// Holds all UI-only state for the TUI (completely decoupled from `ruy::core`).
pub struct App {
    pub messages: Vec<ChatMessage>,
    pub input: String,
    pub input_cursor: usize,
    pub is_streaming: bool,
    pub agent_state: AgentState,
    pub status: String,
    pub model: String,
    pub is_mock: bool,
    pub provider_kind: ProviderKind,
    pub reasoning_effort: ReasoningEffort,
    pub workspace_name: String,
    pub spinner_tick: usize,
    pub turn_started_at: Option<Instant>,
    pub slash_selected: usize,
    pub slash_dismissed: bool,
    pub ttft_ms: Option<u64>,
    pub prompt_tokens: Option<u64>,
    pub completion_tokens: Option<u64>,
    pub turns_completed: usize,
    pub total_prompt_tokens: u64,
    pub total_completion_tokens: u64,
    pub total_cost_usd: Option<f64>,
    pub context_tokens: u64,
    pub context_window: u64,
    pub input_history: Vec<String>,
    pub history_cursor: Option<usize>,
    pub draft_input: String,
    pub scroll: u16,
    pub auto_scroll: bool,
    pub mouse_capture_enabled: bool,
    pub selection: Option<TextSelection>,
    pub copy_toast: Option<(String, Instant)>,
    last_screen_grid: RefCell<Vec<Vec<String>>>,
    clickable_rows: RefCell<Vec<(u16, usize)>>,
    last_max_scroll: Cell<u16>,
    last_step_had_prompt_tokens: bool,
    last_step_had_completion_tokens: bool,
    pub should_quit: bool,
    pub api_key_modal_open: bool,
    pub api_key_provider: ProviderKind,
    pub api_key_input: String,
    pub api_key_error: Option<String>,
    pub provider_modal_open: bool,
    pub provider_selected: usize,
    pub reasoning_modal_open: bool,
    pub reasoning_selected: usize,
    pub model_modal_open: bool,
    pub model_filter: String,
    pub model_list: Vec<String>,
    pub model_selected: usize,
    pub model_loading: bool,
    pub model_error: Option<String>,
    pub sessions_modal_open: bool,
    pub session_list: Vec<SessionSummary>,
    pub session_selected: usize,
    pub pending_approval: Option<PendingApproval>,
}

impl App {
    #[cfg(test)]
    pub fn new(model: String, is_mock: bool) -> Self {
        Self::with_provider(
            model,
            is_mock,
            ProviderKind::AiGateway,
            ReasoningEffort::default(),
        )
    }

    pub fn with_provider(
        model: String,
        is_mock: bool,
        provider_kind: ProviderKind,
        reasoning_effort: ReasoningEffort,
    ) -> Self {
        let context_window = context_window_for_model(&model);
        let api_key_provider = if !is_mock && provider_kind.api_key_env().is_some() {
            provider_kind
        } else {
            ProviderKind::Anthropic
        };
        let provider_selected = ProviderKind::ALL
            .iter()
            .position(|p| *p == provider_kind)
            .unwrap_or(0);
        let reasoning_selected = ReasoningEffort::ALL
            .iter()
            .position(|r| *r == reasoning_effort)
            .unwrap_or(2);
        Self {
            messages: Vec::new(),
            input: String::new(),
            input_cursor: 0,
            is_streaming: false,
            agent_state: AgentState::Idle,
            status: "Idle".into(),
            model,
            is_mock,
            provider_kind,
            reasoning_effort,
            workspace_name: String::new(),
            spinner_tick: 0,
            turn_started_at: None,
            slash_selected: 0,
            slash_dismissed: false,
            ttft_ms: None,
            prompt_tokens: None,
            completion_tokens: None,
            turns_completed: 0,
            total_prompt_tokens: 0,
            total_completion_tokens: 0,
            total_cost_usd: None,
            context_tokens: 0,
            context_window,
            input_history: Vec::new(),
            history_cursor: None,
            draft_input: String::new(),
            scroll: 0,
            auto_scroll: true,
            mouse_capture_enabled: true,
            selection: None,
            copy_toast: None,
            last_screen_grid: RefCell::new(Vec::new()),
            clickable_rows: RefCell::new(Vec::new()),
            last_max_scroll: Cell::new(0),
            last_step_had_prompt_tokens: false,
            last_step_had_completion_tokens: false,
            should_quit: false,
            api_key_modal_open: is_mock,
            api_key_provider,
            api_key_input: String::new(),
            api_key_error: None,
            provider_modal_open: false,
            provider_selected,
            reasoning_modal_open: false,
            reasoning_selected,
            model_modal_open: false,
            model_filter: String::new(),
            model_list: Vec::new(),
            model_selected: 0,
            model_loading: false,
            model_error: None,
            sessions_modal_open: false,
            session_list: Vec::new(),
            session_selected: 0,
            pending_approval: None,
        }
    }

    pub fn set_workspace_name(&mut self, name: impl Into<String>) {
        self.workspace_name = name.into();
    }

    pub fn advance_spinner(&mut self) {
        self.spinner_tick = self.spinner_tick.wrapping_add(1);
    }

    pub fn spinner_frame(&self) -> &'static str {
        SPINNER_FRAMES[self.spinner_tick % SPINNER_FRAMES.len()]
    }

    pub fn has_open_modal(&self) -> bool {
        self.pending_approval.is_some()
            || self.api_key_modal_open
            || self.provider_modal_open
            || self.reasoning_modal_open
            || self.model_modal_open
            || self.sessions_modal_open
    }

    pub fn slash_suggestions(&self) -> Vec<&'static SlashCommandSpec> {
        if self.slash_dismissed
            || self.is_streaming
            || self.has_open_modal()
            || !self.input.starts_with('/')
            || self.input.contains(' ')
            || self.input.contains('\n')
        {
            return Vec::new();
        }
        commands::filter_slash_commands(&self.input)
    }

    pub fn set_input(&mut self, text: String) {
        self.input_cursor = text.chars().count();
        self.input = text;
        self.on_input_changed();
    }

    pub fn clear_input(&mut self) {
        self.input.clear();
        self.input_cursor = 0;
        self.on_input_changed();
    }

    pub fn input_insert_char(&mut self, c: char) {
        let char_len = self.input.chars().count();
        self.input_cursor = self.input_cursor.min(char_len);
        let byte_idx = char_to_byte_idx(&self.input, self.input_cursor);
        self.input.insert(byte_idx, c);
        self.input_cursor += 1;
        self.on_input_changed();
    }

    pub fn input_backspace(&mut self) {
        let char_len = self.input.chars().count();
        self.input_cursor = self.input_cursor.min(char_len);
        if self.input_cursor == 0 {
            return;
        }
        let start = char_to_byte_idx(&self.input, self.input_cursor - 1);
        let end = char_to_byte_idx(&self.input, self.input_cursor);
        self.input.drain(start..end);
        self.input_cursor -= 1;
        self.on_input_changed();
    }

    pub fn input_delete(&mut self) {
        let char_len = self.input.chars().count();
        self.input_cursor = self.input_cursor.min(char_len);
        if self.input_cursor >= char_len {
            return;
        }
        let start = char_to_byte_idx(&self.input, self.input_cursor);
        let end = char_to_byte_idx(&self.input, self.input_cursor + 1);
        self.input.drain(start..end);
        self.on_input_changed();
    }

    pub fn input_move_left(&mut self) {
        let char_len = self.input.chars().count();
        self.input_cursor = self.input_cursor.min(char_len).saturating_sub(1);
    }

    pub fn input_move_right(&mut self) {
        let char_len = self.input.chars().count();
        self.input_cursor = self.input_cursor.min(char_len);
        if self.input_cursor < char_len {
            self.input_cursor += 1;
        }
    }

    pub fn input_move_word_left(&mut self) {
        let chars: Vec<char> = self.input.chars().collect();
        let mut idx = self.input_cursor.min(chars.len());
        while idx > 0 && !is_word_char(chars[idx - 1]) {
            idx -= 1;
        }
        while idx > 0 && is_word_char(chars[idx - 1]) {
            idx -= 1;
        }
        self.input_cursor = idx;
    }

    pub fn input_move_word_right(&mut self) {
        let chars: Vec<char> = self.input.chars().collect();
        let len = chars.len();
        let mut idx = self.input_cursor.min(len);
        while idx < len && !is_word_char(chars[idx]) {
            idx += 1;
        }
        while idx < len && is_word_char(chars[idx]) {
            idx += 1;
        }
        self.input_cursor = idx;
    }

    pub fn input_move_home(&mut self) {
        self.input_cursor = 0;
    }

    pub fn input_move_end(&mut self) {
        self.input_cursor = self.input.chars().count();
    }

    pub fn input_delete_word_back(&mut self) {
        let chars: Vec<char> = self.input.chars().collect();
        let end_char = self.input_cursor.min(chars.len());
        if end_char == 0 {
            self.input_cursor = 0;
            return;
        }
        let mut start_char = end_char;
        while start_char > 0 && !is_word_char(chars[start_char - 1]) {
            start_char -= 1;
        }
        while start_char > 0 && is_word_char(chars[start_char - 1]) {
            start_char -= 1;
        }
        let start = char_to_byte_idx(&self.input, start_char);
        let end = char_to_byte_idx(&self.input, end_char);
        self.input.drain(start..end);
        self.input_cursor = start_char;
        self.on_input_changed();
    }

    pub fn input_delete_to_end(&mut self) {
        let char_len = self.input.chars().count();
        self.input_cursor = self.input_cursor.min(char_len);
        if self.input_cursor >= char_len {
            return;
        }
        let byte_idx = char_to_byte_idx(&self.input, self.input_cursor);
        self.input.truncate(byte_idx);
        self.on_input_changed();
    }

    pub fn on_input_changed(&mut self) {
        self.slash_dismissed = false;
        let count = self.slash_suggestions().len();
        if count == 0 {
            self.slash_selected = 0;
        } else {
            self.slash_selected = self.slash_selected.min(count - 1);
        }
    }

    pub fn slash_select_prev(&mut self) {
        let count = self.slash_suggestions().len();
        if count == 0 {
            self.slash_selected = 0;
        } else {
            self.slash_selected = self.slash_selected.min(count - 1).saturating_sub(1);
        }
    }

    pub fn slash_select_next(&mut self) {
        let count = self.slash_suggestions().len();
        if count == 0 {
            self.slash_selected = 0;
        } else {
            self.slash_selected = (self.slash_selected + 1).min(count - 1);
        }
    }

    pub fn slash_selected_command(&self) -> Option<&'static str> {
        let suggestions = self.slash_suggestions();
        if suggestions.is_empty() {
            return None;
        }
        let idx = self.slash_selected.min(suggestions.len() - 1);
        Some(suggestions[idx].name)
    }

    pub fn slash_autocomplete(&mut self) -> bool {
        let Some(cmd) = self.slash_selected_command() else {
            return false;
        };
        self.input = if cmd == "/rewind" {
            format!("{cmd} ")
        } else {
            cmd.to_string()
        };
        self.input_cursor = self.input.chars().count();
        self.slash_selected = 0;
        self.slash_dismissed = false;
        true
    }

    pub fn approval_select_prev(&mut self) {
        let Some(approval) = &mut self.pending_approval else {
            return;
        };
        let allow_session = approval.allow_session_enabled();
        approval.selected = match approval.selected {
            0 => 0,
            1 => 0,
            2 if allow_session => 1,
            _ => 0,
        };
    }

    pub fn approval_select_next(&mut self) {
        let Some(approval) = &mut self.pending_approval else {
            return;
        };
        let allow_session = approval.allow_session_enabled();
        approval.selected = match approval.selected {
            0 if allow_session => 1,
            0 => 2,
            1 => 2,
            _ => 2,
        };
    }

    pub fn open_api_key_modal(&mut self) {
        let target = if !self.is_mock && self.provider_kind.api_key_env().is_some() {
            self.provider_kind
        } else {
            ProviderKind::Anthropic
        };
        self.open_api_key_modal_for(target);
    }

    pub fn open_api_key_modal_for(&mut self, kind: ProviderKind) {
        self.model_modal_open = false;
        self.provider_modal_open = false;
        self.reasoning_modal_open = false;
        self.sessions_modal_open = false;
        self.api_key_modal_open = true;
        self.api_key_provider = if kind.api_key_env().is_some() {
            kind
        } else {
            ProviderKind::Anthropic
        };
        self.api_key_input.clear();
        self.api_key_error = None;
    }

    pub fn cycle_api_key_provider(&mut self) {
        let list = ProviderKind::KEY_PROVIDERS;
        let idx = list
            .iter()
            .position(|p| *p == self.api_key_provider)
            .unwrap_or(0);
        self.api_key_provider = list[(idx + 1) % list.len()];
        self.api_key_error = None;
    }

    pub fn close_api_key_modal(&mut self) {
        self.api_key_modal_open = false;
        self.api_key_input.clear();
        self.api_key_error = None;
    }

    pub fn open_provider_modal(&mut self) {
        self.api_key_modal_open = false;
        self.model_modal_open = false;
        self.reasoning_modal_open = false;
        self.sessions_modal_open = false;
        self.provider_modal_open = true;
        self.provider_selected = ProviderKind::ALL
            .iter()
            .position(|p| *p == self.provider_kind)
            .unwrap_or(0);
    }

    pub fn close_provider_modal(&mut self) {
        self.provider_modal_open = false;
    }

    pub fn provider_select_prev(&mut self) {
        self.provider_selected = self.provider_selected.saturating_sub(1);
    }

    pub fn provider_select_next(&mut self) {
        let max = ProviderKind::ALL.len().saturating_sub(1);
        self.provider_selected = (self.provider_selected + 1).min(max);
    }

    pub fn chosen_provider_on_enter(&self) -> ProviderKind {
        let idx = self
            .provider_selected
            .min(ProviderKind::ALL.len().saturating_sub(1));
        ProviderKind::ALL[idx]
    }

    pub fn open_reasoning_modal(&mut self) {
        self.api_key_modal_open = false;
        self.model_modal_open = false;
        self.provider_modal_open = false;
        self.sessions_modal_open = false;
        self.reasoning_modal_open = true;
        self.reasoning_selected = ReasoningEffort::ALL
            .iter()
            .position(|r| *r == self.reasoning_effort)
            .unwrap_or(2);
    }

    pub fn close_reasoning_modal(&mut self) {
        self.reasoning_modal_open = false;
    }

    pub fn reasoning_select_prev(&mut self) {
        self.reasoning_selected = self.reasoning_selected.saturating_sub(1);
    }

    pub fn reasoning_select_next(&mut self) {
        let max = ReasoningEffort::ALL.len().saturating_sub(1);
        self.reasoning_selected = (self.reasoning_selected + 1).min(max);
    }

    pub fn chosen_reasoning_on_enter(&self) -> ReasoningEffort {
        let idx = self
            .reasoning_selected
            .min(ReasoningEffort::ALL.len().saturating_sub(1));
        ReasoningEffort::ALL[idx]
    }

    pub fn open_model_modal(&mut self) {
        self.api_key_modal_open = false;
        self.provider_modal_open = false;
        self.reasoning_modal_open = false;
        self.sessions_modal_open = false;
        self.model_modal_open = true;
        self.model_filter.clear();
        self.model_error = None;
        self.model_loading = true;

        let mut models: Vec<String> = self
            .provider_kind
            .default_models()
            .iter()
            .map(|m| (*m).to_string())
            .collect();
        if !self.model.is_empty() && !models.iter().any(|m| m == &self.model) {
            models.insert(0, self.model.clone());
        }
        self.model_selected = models.iter().position(|m| m == &self.model).unwrap_or(0);
        self.model_list = models;
    }

    pub fn close_model_modal(&mut self) {
        self.model_modal_open = false;
        self.model_filter.clear();
        self.model_selected = 0;
        self.model_loading = false;
        self.model_error = None;
    }

    pub fn open_sessions_modal(&mut self, sessions: Vec<SessionSummary>) {
        self.api_key_modal_open = false;
        self.model_modal_open = false;
        self.provider_modal_open = false;
        self.reasoning_modal_open = false;
        self.sessions_modal_open = true;
        self.session_list = sessions;
        self.session_selected = 0;
    }

    pub fn close_sessions_modal(&mut self) {
        self.sessions_modal_open = false;
        self.session_list.clear();
        self.session_selected = 0;
    }

    pub fn session_select_prev(&mut self) {
        let count = self.session_list.len();
        if count == 0 {
            self.session_selected = 0;
        } else {
            self.session_selected = self.session_selected.min(count - 1).saturating_sub(1);
        }
    }

    pub fn session_select_next(&mut self) {
        let count = self.session_list.len();
        if count == 0 {
            self.session_selected = 0;
        } else {
            self.session_selected = (self.session_selected + 1).min(count - 1);
        }
    }

    pub fn chosen_session_on_enter(&self) -> Option<String> {
        if self.session_list.is_empty() {
            return None;
        }
        let idx = self.session_selected.min(self.session_list.len() - 1);
        Some(self.session_list[idx].id.clone())
    }

    pub fn filtered_models(&self) -> Vec<&str> {
        let query = self.model_filter.trim().to_lowercase();
        if query.is_empty() {
            return self.model_list.iter().map(String::as_str).collect();
        }
        self.model_list
            .iter()
            .filter(|m| m.to_lowercase().contains(&query))
            .map(String::as_str)
            .collect()
    }

    pub fn on_models_loaded(&mut self, result: Result<Vec<String>, String>) {
        self.model_loading = false;
        if !self.model_modal_open {
            return;
        }

        match result {
            Ok(mut models) => {
                if models.is_empty() {
                    self.model_error = Some(
                        "Live catalog unavailable (showing defaults): empty model list".into(),
                    );
                    return;
                }

                self.model_error = None;
                let prev_selected = self
                    .filtered_models()
                    .get(self.model_selected)
                    .map(|s| (*s).to_string());

                if !self.model.is_empty() && !models.iter().any(|m| m == &self.model) {
                    models.insert(0, self.model.clone());
                }
                self.model_list = models;

                let filtered = self.filtered_models();
                if filtered.is_empty() {
                    self.model_selected = 0;
                } else if let Some(prev) = prev_selected {
                    self.model_selected = filtered.iter().position(|m| *m == prev).unwrap_or(0);
                } else {
                    self.model_selected = filtered
                        .iter()
                        .position(|m| *m == self.model)
                        .unwrap_or(0);
                }
            }
            Err(err) => {
                self.model_error = Some(format!(
                    "Live catalog unavailable (showing defaults): {err}"
                ));
            }
        }
    }

    pub fn model_select_prev(&mut self) {
        let count = self.filtered_models().len();
        if count == 0 {
            self.model_selected = 0;
        } else {
            self.model_selected = self.model_selected.min(count - 1).saturating_sub(1);
        }
    }

    pub fn model_select_next(&mut self) {
        let count = self.filtered_models().len();
        if count == 0 {
            self.model_selected = 0;
        } else {
            self.model_selected = (self.model_selected + 1).min(count - 1);
        }
    }

    pub fn chosen_model_on_enter(&self) -> Option<String> {
        let filtered = self.filtered_models();
        if !filtered.is_empty() {
            let idx = self.model_selected.min(filtered.len() - 1);
            return Some(filtered[idx].to_string());
        }

        let custom = self.model_filter.trim();
        if custom.is_empty() {
            None
        } else {
            Some(custom.to_string())
        }
    }

    pub fn push_system_message(&mut self, content: impl Into<String>) {
        self.messages.push(ChatMessage::new(Role::System, content));
    }

    pub fn clear_conversation(&mut self) {
        self.messages.clear();
        self.clickable_rows.borrow_mut().clear();
        self.scroll = 0;
        self.auto_scroll = true;
        self.last_max_scroll.set(0);
        self.push_system_message("Conversation cleared.");
    }

    pub fn last_assistant_text(&self) -> Option<&str> {
        self.messages
            .iter()
            .rev()
            .find(|m| m.role == Role::Assistant && !m.content.trim().is_empty())
            .map(|m| m.content.as_str())
    }

    pub fn full_transcript_text(&self) -> String {
        let mut sections = Vec::new();
        for msg in &self.messages {
            if let Some(thinking) = &msg.thinking {
                if !thinking.content.is_empty() {
                    sections.push(format!("[Thinking]\n{}", thinking.content));
                }
                continue;
            }
            if let Some(card) = &msg.tool {
                let mut entry = format!("[Tool: {}]", card.name);
                if !card.arguments.is_empty() {
                    entry.push_str(&format!("\nargs: {}", card.arguments));
                }
                if let Some(output) = &card.output {
                    let label = if card.is_error { "error" } else { "output" };
                    entry.push_str(&format!("\n{label}: {output}"));
                }
                sections.push(entry);
                continue;
            }
            match msg.role {
                Role::User => sections.push(format!("You:\n{}", msg.content)),
                Role::Assistant => {
                    if !msg.content.is_empty() {
                        sections.push(format!("ruy:\n{}", msg.content));
                    }
                }
                Role::System => {
                    if !msg.content.is_empty() {
                        sections.push(format!("[System]\n{}", msg.content));
                    }
                }
                Role::Tool => {
                    if !msg.content.is_empty() {
                        sections.push(format!("[Tool]\n{}", msg.content));
                    }
                }
                Role::Thinking => {}
            }
        }
        sections.join("\n\n")
    }

    pub fn context_usage_percent(&self) -> u8 {
        if self.context_window == 0 {
            return 0;
        }
        let pct = (self.context_tokens as f64 / self.context_window as f64) * 100.0;
        pct.round().clamp(0.0, 100.0) as u8
    }

    pub fn format_context_bar(&self) -> (String, Color) {
        let pct = self.context_usage_percent();
        let filled = ((pct as usize * 5) + 50) / 100;
        let filled = filled.min(5);
        let empty = 5 - filled;
        let bar = format!("ctx:[{}{}] {}%", "█".repeat(filled), "░".repeat(empty), pct);
        let color = if pct >= 85 {
            Color::Red
        } else if pct >= 70 {
            Color::Yellow
        } else {
            Color::Green
        };
        (bar, color)
    }

    pub fn format_cost_summary(&self) -> String {
        let total_tokens = self
            .total_prompt_tokens
            .saturating_add(self.total_completion_tokens);
        let ttft = self
            .ttft_ms
            .map(|ms| format!("{ms}ms"))
            .unwrap_or_else(|| "n/a".into());
        let cost = self
            .total_cost_usd
            .map(|usd| format!("${usd:.6}"))
            .unwrap_or_else(|| "n/a".into());
        format!(
            "Session summary:\n\
             - Model: {model}{mock}\n\
             - Turns completed: {turns}\n\
             - Tokens: {prompt} prompt / {completion} completion / {total} total\n\
             - Last TTFT: {ttft}\n\
             - Total cost: {cost}",
            model = self.model,
            mock = if self.is_mock { " [mock]" } else { "" },
            turns = self.turns_completed,
            prompt = self.total_prompt_tokens,
            completion = self.total_completion_tokens,
            total = total_tokens,
            ttft = ttft,
            cost = cost,
        )
    }

    pub fn record_history(&mut self, entry: &str) {
        let trimmed = entry.trim();
        if trimmed.is_empty() {
            return;
        }
        if self.input_history.last().map(String::as_str) != Some(trimmed) {
            self.input_history.push(trimmed.to_string());
        }
        self.history_cursor = None;
        self.draft_input.clear();
    }

    pub fn history_prev(&mut self) {
        if self.input_history.is_empty() {
            return;
        }
        match self.history_cursor {
            None => {
                self.draft_input = self.input.clone();
                let idx = self.input_history.len() - 1;
                self.history_cursor = Some(idx);
                self.input = self.input_history[idx].clone();
            }
            Some(0) => {}
            Some(idx) => {
                let prev = idx - 1;
                self.history_cursor = Some(prev);
                self.input = self.input_history[prev].clone();
            }
        }
        self.input_cursor = self.input.chars().count();
        self.on_input_changed();
    }

    pub fn history_next(&mut self) {
        let Some(idx) = self.history_cursor else {
            return;
        };
        if idx + 1 < self.input_history.len() {
            let next = idx + 1;
            self.history_cursor = Some(next);
            self.input = self.input_history[next].clone();
        } else {
            self.history_cursor = None;
            self.input = std::mem::take(&mut self.draft_input);
        }
        self.input_cursor = self.input.chars().count();
        self.on_input_changed();
    }

    /// Toggles expand/collapse state across all tool cards and thinking blocks in the transcript.
    /// If any card or thinking block is collapsed, all are expanded; otherwise all are collapsed.
    pub fn toggle_tool_cards(&mut self) {
        let any_collapsed = self.messages.iter().any(|m| {
            m.tool.as_ref().is_some_and(|card| card.collapsed)
                || m.thinking.as_ref().is_some_and(|t| t.collapsed)
        });

        let target_collapsed = !any_collapsed;
        for msg in &mut self.messages {
            if let Some(card) = &mut msg.tool {
                card.collapsed = target_collapsed;
            }
            if let Some(thinking) = &mut msg.thinking {
                thinking.collapsed = target_collapsed;
            }
        }
    }

    /// Toggles expand/collapse state across all thinking blocks in the transcript.
    /// If any thinking block is collapsed, all are expanded; otherwise all are collapsed.
    pub fn toggle_thinking_blocks(&mut self) {
        let any_collapsed = self
            .messages
            .iter()
            .any(|m| m.thinking.as_ref().is_some_and(|t| t.collapsed));

        let target_collapsed = !any_collapsed;
        for msg in &mut self.messages {
            if let Some(thinking) = &mut msg.thinking {
                thinking.collapsed = target_collapsed;
            }
        }
    }

    /// Toggles the collapsed state of a thinking block or tool card header at screen `row`.
    /// Returns `true` if a matching block was toggled.
    pub fn toggle_message_at_row(&mut self, row: u16) -> bool {
        if self.has_open_modal() {
            return false;
        }
        let msg_idx = self
            .clickable_rows
            .borrow()
            .iter()
            .find(|(r, _)| *r == row)
            .map(|(_, idx)| *idx);
        let Some(idx) = msg_idx else {
            return false;
        };
        let Some(msg) = self.messages.get_mut(idx) else {
            return false;
        };
        if let Some(thinking) = &mut msg.thinking {
            thinking.collapsed = !thinking.collapsed;
            return true;
        }
        if let Some(card) = &mut msg.tool {
            card.collapsed = !card.collapsed;
            return true;
        }
        false
    }

    fn finalize_active_thinking(&mut self) {
        for msg in &mut self.messages {
            if let Some(thinking) = &mut msg.thinking
                && thinking.elapsed_ms.is_none()
            {
                thinking.elapsed_ms = thinking
                    .started_at
                    .take()
                    .map(|t| t.elapsed().as_millis() as u64)
                    .or(Some(0));
                thinking.collapsed = true;
            }
        }
    }

    /// Takes the current input text (if non-empty), appends it to the transcript
    /// as a User message, clears the input box, records history, and returns the prompt to send.
    pub fn take_input(&mut self) -> Option<String> {
        let trimmed = self.input.trim();
        if trimmed.is_empty() {
            return None;
        }

        let prompt = trimmed.to_string();
        self.input.clear();
        self.input_cursor = 0;
        self.slash_selected = 0;
        self.slash_dismissed = false;
        self.record_history(&prompt);
        self.auto_scroll = true;
        self.messages.push(ChatMessage::new(Role::User, prompt.clone()));
        Some(prompt)
    }

    /// Updates UI state in response to an event from the background agent brain.
    pub fn on_agent_event(&mut self, event: AgentEvent) {
        match event {
            AgentEvent::TurnStarted => {
                self.is_streaming = true;
                self.agent_state = AgentState::Streaming;
                self.status = "Streaming...".into();
                self.turn_started_at = Some(Instant::now());
            }
            AgentEvent::StateChanged(state) => {
                self.agent_state = state;
                match state {
                    AgentState::Idle => {
                        self.is_streaming = false;
                        self.status = "Idle".into();
                        self.pending_approval = None;
                        self.turn_started_at = None;
                        self.finalize_active_thinking();
                    }
                    AgentState::Streaming => {
                        self.is_streaming = true;
                        self.status = "Streaming...".into();
                    }
                    AgentState::AwaitingApproval => {
                        self.is_streaming = true;
                        self.status = "Awaiting approval...".into();
                    }
                    AgentState::ExecutingTools => {
                        self.is_streaming = true;
                        self.status = "Running tools...".into();
                    }
                    AgentState::Cancelled => {
                        self.is_streaming = false;
                        self.status = "Cancelled".into();
                        self.pending_approval = None;
                        self.turn_started_at = None;
                        self.finalize_active_thinking();
                    }
                    AgentState::Error => {
                        self.is_streaming = false;
                        self.status = "Error".into();
                        self.pending_approval = None;
                        self.turn_started_at = None;
                        self.finalize_active_thinking();
                    }
                }
            }
            AgentEvent::ApprovalRequested {
                id,
                tool_name,
                arguments,
                risk,
            } => {
                self.is_streaming = true;
                self.agent_state = AgentState::AwaitingApproval;
                self.status = "Awaiting approval...".into();
                self.pending_approval = Some(PendingApproval {
                    id,
                    tool_name,
                    arguments,
                    risk,
                    selected: 0,
                });
            }
            AgentEvent::ReasoningDelta(chunk) => {
                if chunk.is_empty() {
                    return;
                }
                if !matches!(
                    self.messages.last(),
                    Some(m) if m.role == Role::Thinking
                        && m.thinking.as_ref().is_some_and(|t| t.elapsed_ms.is_none())
                ) {
                    self.messages.push(ChatMessage::thinking_block());
                }
                if let Some(thinking) = self.messages.last_mut().and_then(|m| m.thinking.as_mut()) {
                    thinking.content.push_str(&chunk);
                }
            }
            AgentEvent::TextDelta(chunk) => {
                if chunk.is_empty() {
                    return;
                }
                self.finalize_active_thinking();
                if !matches!(self.messages.last(), Some(m) if m.role == Role::Assistant) {
                    self.messages.push(ChatMessage::new(Role::Assistant, ""));
                }
                if let Some(last) = self.messages.last_mut() {
                    last.content.push_str(&chunk);
                }
            }
            AgentEvent::ToolCallStarted {
                id,
                name,
                arguments,
            } => {
                self.finalize_active_thinking();
                if matches!(
                    self.messages.last(),
                    Some(msg) if msg.role == Role::Assistant && msg.content.is_empty()
                ) {
                    self.messages.pop();
                }
                let collapsed = name != "edit_file";
                self.messages.push(ChatMessage::tool_card(ToolCard {
                    id,
                    name,
                    arguments,
                    live_output: String::new(),
                    output: None,
                    is_error: false,
                    collapsed,
                }));
            }
            AgentEvent::ToolOutputDelta { id, chunk } => {
                if chunk.is_empty() {
                    return;
                }
                if let Some(card) = self
                    .messages
                    .iter_mut()
                    .rev()
                    .find_map(|msg| {
                        msg.tool
                            .as_mut()
                            .filter(|card| card.id == id && card.output.is_none())
                    })
                {
                    card.live_output.push_str(&chunk);
                    trim_front_to_max_bytes(&mut card.live_output, MAX_LIVE_TOOL_OUTPUT_BYTES);
                }
            }
            AgentEvent::ToolCallFinished {
                id,
                name,
                output,
                is_error,
            } => {
                let matched_idx = self
                    .messages
                    .iter()
                    .rposition(|msg| {
                        msg.tool
                            .as_ref()
                            .is_some_and(|card| card.id == id && card.output.is_none())
                    })
                    .or_else(|| {
                        self.messages.iter().rposition(|msg| {
                            msg.tool
                                .as_ref()
                                .is_some_and(|card| card.name == name && card.output.is_none())
                        })
                    });

                if let Some(card) = matched_idx.and_then(|idx| self.messages[idx].tool.as_mut()) {
                    card.live_output.clear();
                    card.output = Some(output);
                    card.is_error = is_error;
                } else {
                    let collapsed = name != "edit_file";
                    self.messages.push(ChatMessage::tool_card(ToolCard {
                        id,
                        name,
                        arguments: String::new(),
                        live_output: String::new(),
                        output: Some(output),
                        is_error,
                        collapsed,
                    }));
                }
            }
            AgentEvent::TurnMetrics {
                ttft_ms,
                prompt_tokens,
                completion_tokens,
                ..
            } => {
                if ttft_ms.is_some() {
                    self.ttft_ms = ttft_ms;
                }
                self.last_step_had_prompt_tokens = prompt_tokens.is_some();
                self.last_step_had_completion_tokens = completion_tokens.is_some();
                if let Some(p) = prompt_tokens {
                    self.prompt_tokens = Some(p);
                    self.total_prompt_tokens = self.total_prompt_tokens.saturating_add(p);
                }
                if let Some(c) = completion_tokens {
                    self.completion_tokens = Some(c);
                    self.total_completion_tokens = self.total_completion_tokens.saturating_add(c);
                }
            }
            AgentEvent::CostUpdated {
                cost_usd,
                prompt_tokens,
                completion_tokens,
            } => {
                if let Some(cost) = cost_usd {
                    self.total_cost_usd = Some(self.total_cost_usd.unwrap_or(0.0) + cost);
                }
                if let Some(p) = prompt_tokens {
                    if !self.last_step_had_prompt_tokens {
                        self.total_prompt_tokens = self.total_prompt_tokens.saturating_add(p);
                        self.last_step_had_prompt_tokens = true;
                    }
                    self.prompt_tokens = Some(p);
                }
                if let Some(c) = completion_tokens {
                    if !self.last_step_had_completion_tokens {
                        self.total_completion_tokens =
                            self.total_completion_tokens.saturating_add(c);
                        self.last_step_had_completion_tokens = true;
                    }
                    self.completion_tokens = Some(c);
                }
            }
            AgentEvent::BudgetExceeded(reason) => {
                self.push_system_message(format!("Budget exceeded: {reason}"));
            }
            AgentEvent::LoopDetected(reason) => {
                self.push_system_message(format!("Loop detected: {reason}"));
            }
            AgentEvent::ProviderChanged {
                model,
                is_mock,
                provider_kind,
                reasoning_effort,
            } => {
                self.model = model.clone();
                self.is_mock = is_mock;
                self.provider_kind = provider_kind;
                self.reasoning_effort = reasoning_effort;
                self.context_window = context_window_for_model(&model);
                let msg = if is_mock {
                    format!("Switched to mock provider ({model}).")
                } else if model_supports_reasoning(&model) {
                    format!(
                        "Connected to {} · {model} (thinking: {}).",
                        provider_kind.display_name(),
                        reasoning_effort.as_str()
                    )
                } else {
                    format!("Connected to {} · {model}.", provider_kind.display_name())
                };
                self.push_system_message(msg);
            }
            AgentEvent::ContextUsage {
                estimated_tokens,
                context_window,
            } => {
                self.context_tokens = estimated_tokens;
                self.context_window = context_window;
            }
            AgentEvent::Compacted {
                before_messages,
                after_messages,
                before_tokens,
                after_tokens,
            } => {
                self.push_system_message(format!(
                    "Compacted history: {before_messages} -> {after_messages} msgs (~{before_tokens} -> ~{after_tokens} tokens)."
                ));
            }
            AgentEvent::SessionLoaded {
                session_id,
                messages,
                node_count,
            } => {
                self.messages.clear();
                for msg in messages {
                    match msg.role {
                        ChatRole::System => {}
                        ChatRole::User => {
                            self.messages
                                .push(ChatMessage::new(Role::User, msg.content.unwrap_or_default()));
                        }
                        ChatRole::Assistant => {
                            if let Some(content) = msg.content
                                && !content.is_empty()
                            {
                                self.messages.push(ChatMessage::new(Role::Assistant, content));
                            }
                            for call in msg.tool_calls {
                                let collapsed = call.name != "edit_file";
                                self.messages.push(ChatMessage::tool_card(ToolCard {
                                    id: call.id,
                                    name: call.name,
                                    arguments: call.arguments,
                                    live_output: String::new(),
                                    output: None,
                                    is_error: false,
                                    collapsed,
                                }));
                            }
                        }
                        ChatRole::Tool => {
                            let output = msg.content.unwrap_or_default();
                            let call_id = msg.tool_call_id.unwrap_or_default();
                            let name = msg.name.unwrap_or_else(|| "tool".into());
                            let matched_idx = self
                                .messages
                                .iter()
                                .rposition(|m| {
                                    m.tool.as_ref().is_some_and(|card| {
                                        !call_id.is_empty()
                                            && card.id == call_id
                                            && card.output.is_none()
                                    })
                                })
                                .or_else(|| {
                                    self.messages.iter().rposition(|m| {
                                        m.tool.as_ref().is_some_and(|card| {
                                            card.name == name && card.output.is_none()
                                        })
                                    })
                                });
                            if let Some(card) =
                                matched_idx.and_then(|idx| self.messages[idx].tool.as_mut())
                            {
                                card.output = Some(output);
                            } else {
                                let collapsed = name != "edit_file";
                                self.messages.push(ChatMessage::tool_card(ToolCard {
                                    id: call_id,
                                    name,
                                    arguments: String::new(),
                                    live_output: String::new(),
                                    output: Some(output),
                                    is_error: false,
                                    collapsed,
                                }));
                            }
                        }
                    }
                }
                self.scroll = 0;
                self.auto_scroll = true;
                self.last_max_scroll.set(0);
                self.status = "Idle".into();
                self.push_system_message(format!(
                    "Loaded session {session_id} ({node_count} nodes)."
                ));
            }
            AgentEvent::ReplayTrace { session_id, steps } => {
                let mut lines = vec![format!(
                    "Replay trace for {session_id} ({} steps):",
                    steps.len()
                )];
                for step in steps {
                    let parent = step
                        .parent_id
                        .as_deref()
                        .map(|p| format!("<- {p}"))
                        .unwrap_or_else(|| "root".into());
                    lines.push(format!(
                        "  #{} [{}] {} ({parent}): {}",
                        step.step, step.role, step.node_id, step.summary
                    ));
                }
                self.auto_scroll = true;
                self.push_system_message(lines.join("\n"));
            }
            AgentEvent::HistoryCleared => {
                self.status = "Idle".into();
            }
            AgentEvent::TurnFinished => {
                self.is_streaming = false;
                self.agent_state = AgentState::Idle;
                self.status = "Idle".into();
                self.pending_approval = None;
                self.turn_started_at = None;
                self.finalize_active_thinking();
                self.turns_completed += 1;
                if matches!(
                    self.messages.last(),
                    Some(msg) if msg.role == Role::Assistant && msg.content.is_empty()
                ) {
                    self.messages.pop();
                }
            }
            AgentEvent::Cancelled => {
                self.is_streaming = false;
                self.agent_state = AgentState::Cancelled;
                self.status = "Cancelled".into();
                self.pending_approval = None;
                self.turn_started_at = None;
                self.finalize_active_thinking();
                if let Some(last) = self.messages.last_mut()
                    && last.role == Role::Assistant
                    && !last.content.is_empty()
                {
                    last.content.push_str(" [cancelled]");
                }
            }
            AgentEvent::Error(err) => {
                self.pending_approval = None;
                if self.is_streaming {
                    self.is_streaming = false;
                    self.agent_state = AgentState::Error;
                    self.status = "Error".into();
                    self.turn_started_at = None;
                    self.finalize_active_thinking();
                    if matches!(
                        self.messages.last(),
                        Some(msg) if msg.role == Role::Assistant && msg.content.is_empty()
                    ) {
                        self.messages.pop();
                    }
                }
                self.push_system_message(format!("Error: {err}"));
            }
        }
    }

    pub fn scroll_by(&mut self, delta: i32) {
        if delta < 0 {
            let amount = delta.unsigned_abs().min(u16::MAX as u32) as u16;
            self.scroll_up_by(amount);
        } else if delta > 0 {
            let amount = (delta as u32).min(u16::MAX as u32) as u16;
            self.scroll_down_by(amount);
        }
    }

    pub fn scroll_up_by(&mut self, lines: u16) {
        let max = self.last_max_scroll.get();
        if max == 0 {
            self.scroll = 0;
            self.auto_scroll = true;
            return;
        }
        if self.auto_scroll {
            self.scroll = max;
            self.auto_scroll = false;
        }
        self.scroll = self.scroll.saturating_sub(lines);
    }

    pub fn scroll_down_by(&mut self, lines: u16) {
        let max = self.last_max_scroll.get();
        if max == 0 {
            self.scroll = 0;
            self.auto_scroll = true;
            return;
        }
        if self.auto_scroll {
            self.scroll = max;
            return;
        }
        let next = self.scroll.saturating_add(lines);
        if next >= max {
            self.scroll = max;
            self.auto_scroll = true;
        } else {
            self.scroll = next;
        }
    }

    pub fn scroll_to_top(&mut self) {
        let max = self.last_max_scroll.get();
        self.scroll = 0;
        self.auto_scroll = max == 0;
    }

    pub fn scroll_to_bottom(&mut self) {
        self.scroll = self.last_max_scroll.get();
        self.auto_scroll = true;
    }

    /// Draws the entire TUI frame from current state (Header + Transcript + Input + Footer + optional popup/modal).
    pub fn set_copy_toast(&mut self, msg: impl Into<String>) {
        self.copy_toast = Some((msg.into(), Instant::now()));
    }

    pub fn active_copy_toast(&self) -> Option<&str> {
        self.copy_toast.as_ref().and_then(|(msg, at)| {
            if at.elapsed() < COPY_TOAST_DURATION {
                Some(msg.as_str())
            } else {
                None
            }
        })
    }

    pub fn clear_expired_copy_toast(&mut self) -> bool {
        if self
            .copy_toast
            .as_ref()
            .is_some_and(|(_, at)| at.elapsed() >= COPY_TOAST_DURATION)
        {
            self.copy_toast = None;
            true
        } else {
            false
        }
    }

    /// Captures the rendered cell symbols into `last_screen_grid` and applies
    /// the real-time selection highlight overlay when dragging.
    pub fn finish_frame_with_selection(&self, frame: &mut Frame) {
        let area = frame.area();
        let buf = frame.buffer_mut();
        let width = area.width as usize;
        let height = area.height as usize;

        let mut grid = Vec::with_capacity(height);
        for row in 0..area.height {
            let y = area.y + row;
            let mut row_cells = Vec::with_capacity(width);
            for col in 0..area.width {
                let x = area.x + col;
                if let Some(cell) = buf.cell((x, y)) {
                    row_cells.push(cell.symbol().to_string());
                } else {
                    row_cells.push(" ".to_string());
                }
            }
            grid.push(row_cells);
        }
        *self.last_screen_grid.borrow_mut() = grid;

        let Some(sel) = self.selection else {
            return;
        };
        if sel.start == sel.end {
            return;
        }
        let ((start_col, start_row), (end_col, end_row)) = sel.normalized();
        let highlight_style = Style::default().bg(SELECTION_BG).fg(Color::White);

        for row in start_row..=end_row {
            if row < area.y || row >= area.bottom() {
                continue;
            }
            let col_start = if row == start_row {
                start_col.max(area.x)
            } else {
                area.x
            };
            let col_end = if row == end_row {
                end_col.min(area.right().saturating_sub(1))
            } else {
                area.right().saturating_sub(1)
            };
            if col_start > col_end {
                continue;
            }
            for col in col_start..=col_end {
                if let Some(cell) = buf.cell_mut((col, row)) {
                    cell.set_style(highlight_style);
                }
            }
        }
    }

    /// Extracts text from `last_screen_grid` for the normalized `(start, end)` range.
    pub fn extract_selected_text(&self, sel: TextSelection) -> String {
        let grid = self.last_screen_grid.borrow();
        if grid.is_empty() {
            return String::new();
        }
        let ((start_col, start_row), (end_col, end_row)) = sel.normalized();
        if start_row as usize >= grid.len() {
            return String::new();
        }
        let last_row_idx = grid.len() - 1;
        let r_start = start_row as usize;
        let r_end = (end_row as usize).min(last_row_idx);

        let mut lines: Vec<String> = Vec::with_capacity(r_end.saturating_sub(r_start) + 1);
        for (row_idx, row_cells) in grid.iter().enumerate().take(r_end + 1).skip(r_start) {
            if row_cells.is_empty() {
                lines.push(String::new());
                continue;
            }
            let c_start = if row_idx == r_start {
                start_col as usize
            } else {
                0
            };
            let c_end = if row_idx == r_end {
                (end_col as usize).min(row_cells.len() - 1)
            } else {
                row_cells.len() - 1
            };
            if c_start > c_end || c_start >= row_cells.len() {
                lines.push(String::new());
                continue;
            }
            let line: String = row_cells[c_start..=c_end]
                .iter()
                .map(String::as_str)
                .collect();
            lines.push(line.trim_end().to_string());
        }

        let joined = lines.join("\n");
        let Some(first_idx) = joined.find(|c: char| c != '\n') else {
            return String::new();
        };
        let last_idx = joined.rfind(|c: char| c != '\n').unwrap_or(first_idx);
        joined[first_idx..=last_idx].to_string()
    }

    pub fn draw(&self, frame: &mut Frame) {
        let area = frame.area();
        // Inner width of composer: full width - 2 borders - 2 prefix ("❯ " / "  ").
        let input_text_width = area.width.saturating_sub(4).max(1) as usize;
        let (input_rows, cursor_row, cursor_col) =
            wrap_input_lines_with_cursor(&self.input, input_text_width, self.input_cursor);
        let input_height = (input_rows.len() as u16).clamp(1, 4) + 2;
        let input_visible_rows = input_height.saturating_sub(2) as usize;
        let input_scroll =
            input_scroll_y(input_rows.len(), input_visible_rows, cursor_row as usize);

        let progress_height = u16::from(self.is_streaming);

        let chunks = Layout::default()
            .direction(Direction::Vertical)
            .constraints([
                Constraint::Length(1),
                Constraint::Min(1),
                Constraint::Length(progress_height),
                Constraint::Length(input_height),
                Constraint::Length(1),
            ])
            .split(area);

        let header_area = chunks[0];
        let transcript_area = chunks[1];
        let progress_area = chunks[2];
        let input_area = chunks[3];
        let footer_area = chunks[4];

        self.draw_header(frame, header_area);
        self.draw_transcript(frame, transcript_area);
        if self.is_streaming {
            self.draw_progress_bar(frame, progress_area);
        }
        self.draw_input(frame, input_area, &input_rows, input_scroll);
        self.draw_footer(frame, footer_area);

        if let Some(approval) = &self.pending_approval {
            self.draw_approval_modal(frame, approval);
        } else if self.api_key_modal_open {
            self.draw_api_key_modal(frame);
        } else if self.provider_modal_open {
            self.draw_provider_modal(frame);
        } else if self.reasoning_modal_open {
            self.draw_reasoning_modal(frame);
        } else if self.model_modal_open {
            self.draw_model_modal(frame);
        } else if self.sessions_modal_open {
            self.draw_sessions_modal(frame);
        } else {
            let suggestions = self.slash_suggestions();
            if !suggestions.is_empty() {
                self.draw_slash_suggestions(frame, transcript_area, input_area, &suggestions);
            }

            let inner = Rect::new(
                input_area.x + 1,
                input_area.y + 1,
                input_area.width.saturating_sub(2),
                input_area.height.saturating_sub(2),
            );
            if inner.width > 0 && inner.height > 0 {
                let rel_row = cursor_row.saturating_sub(input_scroll as u16);
                let cursor_x =
                    (inner.x + 2 + cursor_col).min(inner.right().saturating_sub(1));
                let cursor_y = (inner.y + rel_row).min(inner.bottom().saturating_sub(1));
                frame.set_cursor_position(Position::new(cursor_x, cursor_y));
            }
        }
    }

    fn draw_header(&self, frame: &mut Frame, area: Rect) {
        if area.width == 0 || area.height == 0 {
            return;
        }
        let bg = Style::default().bg(HEADER_BG);
        let div_style = bg.fg(DIVIDER_FG);

        let (state_text, state_color, state_bold) =
            if self.pending_approval.is_some() || self.agent_state == AgentState::AwaitingApproval {
                ("▲ Approval".to_string(), Color::Yellow, true)
            } else if self.is_streaming {
                let label = if self.agent_state == AgentState::ExecutingTools {
                    "Running tools…"
                } else {
                    "Thinking…"
                };
                (format!("{} {label}", self.spinner_frame()), Color::Cyan, true)
            } else if self.agent_state == AgentState::Error {
                ("✕ Error".to_string(), Color::Red, true)
            } else if self.agent_state == AgentState::Cancelled {
                ("◦ Cancelled".to_string(), Color::Yellow, false)
            } else {
                ("● Ready".to_string(), Color::Green, false)
            };

        let mut state_style = bg.fg(state_color);
        if state_bold {
            state_style = state_style.add_modifier(Modifier::BOLD);
        }

        let (ctx_raw, ctx_color) = self.format_context_bar();
        let ctx_display = ctx_raw.replace("ctx:", "ctx ");

        let mut right_spans = Vec::new();
        if !self.mouse_capture_enabled {
            right_spans.push(Span::styled(
                "[SELECT]",
                bg.fg(Color::Yellow).add_modifier(Modifier::BOLD),
            ));
            right_spans.push(Span::styled("  │  ", div_style));
        }
        right_spans.push(Span::styled(state_text, state_style));
        right_spans.push(Span::styled("  │  ", div_style));
        right_spans.push(Span::styled(ctx_display, bg.fg(ctx_color)));
        right_spans.push(Span::styled(" ", bg));
        let right_width: usize = right_spans.iter().map(Span::width).sum();

        let mut left_spans = vec![
            Span::styled(
                " ◆ ruy ",
                bg.fg(Color::Cyan).add_modifier(Modifier::BOLD),
            ),
            Span::styled("│ ", div_style),
        ];
        if !self.is_mock {
            left_spans.push(Span::styled(
                self.provider_kind.display_name(),
                bg.fg(MUTED_FG),
            ));
            left_spans.push(Span::styled(" · ", div_style));
        }
        left_spans.push(Span::styled(
            self.model.clone(),
            bg.fg(Color::White).add_modifier(Modifier::BOLD),
        ));
        if self.is_mock {
            left_spans.push(Span::styled(" [mock]", bg.fg(Color::Yellow)));
        } else if model_supports_reasoning(&self.model) {
            if self.reasoning_effort == ReasoningEffort::Off {
                left_spans.push(Span::styled("  ✦ think:off", bg.fg(MUTED_FG)));
            } else {
                left_spans.push(Span::styled(
                    format!("  ✦ think:{}", self.reasoning_effort.short_label()),
                    bg.fg(Color::Cyan),
                ));
            }
        }

        let base_left_width: usize = left_spans.iter().map(Span::width).sum();
        if !self.workspace_name.is_empty() {
            let ws_extra = 5 + Span::raw(self.workspace_name.as_str()).width();
            if base_left_width + ws_extra + 2 + right_width <= area.width as usize {
                left_spans.push(Span::styled("  │  ", div_style));
                left_spans.push(Span::styled(
                    self.workspace_name.clone(),
                    bg.fg(Color::Indexed(248)),
                ));
            }
        }

        let left_width: usize = left_spans.iter().map(Span::width).sum();
        let gap = (area.width as usize).saturating_sub(left_width + right_width);

        let mut spans = left_spans;
        if gap > 0 {
            spans.push(Span::styled(" ".repeat(gap), bg));
        }
        spans.extend(right_spans);

        let header = Paragraph::new(Line::from(spans)).style(bg);
        frame.render_widget(header, area);
    }

    fn draw_transcript(&self, frame: &mut Frame, area: Rect) {
        if area.width == 0 || area.height == 0 {
            return;
        }

        if self.messages.is_empty() && !self.is_streaming {
            self.last_max_scroll.set(0);
            self.clickable_rows.borrow_mut().clear();
            self.draw_welcome(frame, area);
            return;
        }

        // Borderless padded content area: 2 cols left, 2 cols right (room for scrollbar).
        let content_area = Rect::new(
            area.x.saturating_add(2),
            area.y,
            area.width.saturating_sub(4),
            area.height,
        );
        let inner_width = content_area.width as usize;
        let inner_height = content_area.height as usize;
        let md_width = inner_width.saturating_sub(2).max(1);

        let mut lines: Vec<Line<'static>> = vec![Line::from("")];
        let mut clickable_logical_lines: Vec<(usize, usize)> = Vec::new();
        let mut has_rendered_any = false;
        let mut prev_is_compact = false;
        let last_idx = self.messages.len().saturating_sub(1);

        for (idx, msg) in self.messages.iter().enumerate() {
            if let Some(thinking) = &msg.thinking {
                if has_rendered_any && !prev_is_compact {
                    lines.push(Line::from(""));
                }
                let header_line_idx = lines.len();
                render_thinking_block(thinking, self.spinner_frame(), &mut lines);
                clickable_logical_lines.push((header_line_idx, idx));
                has_rendered_any = true;
                prev_is_compact = true;
                continue;
            }

            if let Some(card) = &msg.tool {
                if has_rendered_any && !prev_is_compact {
                    lines.push(Line::from(""));
                }
                let header_line_idx = lines.len();
                render_tool_card(card, self.spinner_frame(), &mut lines);
                clickable_logical_lines.push((header_line_idx, idx));
                has_rendered_any = true;
                prev_is_compact = true;
                continue;
            }

            match msg.role {
                Role::User => {
                    if has_rendered_any {
                        lines.push(Line::from(""));
                    }
                    let bar = Span::styled("▎ ", Style::default().fg(Color::Cyan));
                    lines.push(Line::from(vec![
                        bar.clone(),
                        Span::styled(
                            "You",
                            Style::default()
                                .fg(Color::Cyan)
                                .add_modifier(Modifier::BOLD),
                        ),
                    ]));
                    for content_line in msg.content.split('\n') {
                        lines.push(Line::from(vec![
                            bar.clone(),
                            Span::styled(
                                content_line.to_string(),
                                Style::default().fg(Color::White),
                            ),
                        ]));
                    }
                    has_rendered_any = true;
                    prev_is_compact = false;
                }
                Role::Assistant => {
                    if msg.content.is_empty() {
                        continue;
                    }
                    if has_rendered_any {
                        lines.push(Line::from(""));
                    }
                    lines.push(Line::from(vec![
                        Span::styled(
                            "◆ ",
                            Style::default()
                                .fg(Color::Green)
                                .add_modifier(Modifier::BOLD),
                        ),
                        Span::styled(
                            "ruy",
                            Style::default()
                                .fg(Color::White)
                                .add_modifier(Modifier::BOLD),
                        ),
                    ]));
                    let md_lines = markdown::render_markdown_with_width(&msg.content, md_width);
                    let show_cursor = idx == last_idx
                        && self.is_streaming
                        && self.agent_state == AgentState::Streaming;
                    let md_count = md_lines.len();
                    for (md_idx, md_line) in md_lines.into_iter().enumerate() {
                        let mut spans = Vec::with_capacity(md_line.spans.len() + 2);
                        spans.push(Span::raw("  "));
                        spans.extend(md_line.spans);
                        if show_cursor && md_idx + 1 == md_count {
                            spans.push(Span::styled("▍", Style::default().fg(Color::Cyan)));
                        }
                        lines.push(Line::from(spans));
                    }
                    has_rendered_any = true;
                    prev_is_compact = false;
                }
                Role::Thinking => {}
                Role::System => {
                    if has_rendered_any {
                        lines.push(Line::from(""));
                    }
                    let is_err = msg.content.starts_with("Error:")
                        || msg.content.starts_with("Failed")
                        || msg.content.starts_with("Budget exceeded:")
                        || msg.content.starts_with("Loop detected:");
                    let sys_style = Style::default().fg(if is_err { Color::Red } else { SYS_FG });
                    let mut msg_lines = msg.content.split('\n');
                    let first = msg_lines.next().unwrap_or("");
                    lines.push(Line::from(vec![
                        Span::styled("  • ", sys_style),
                        Span::styled(first.to_string(), sys_style),
                    ]));
                    for continuation in msg_lines {
                        lines.push(Line::from(Span::styled(
                            format!("    {continuation}"),
                            sys_style,
                        )));
                    }
                    has_rendered_any = true;
                    prev_is_compact = false;
                }
                Role::Tool => {
                    if has_rendered_any {
                        lines.push(Line::from(""));
                    }
                    let mut msg_lines = msg.content.split('\n');
                    let first = msg_lines.next().unwrap_or("");
                    lines.push(Line::from(vec![
                        Span::styled(
                            "  ▸ ",
                            Style::default()
                                .fg(Color::Magenta)
                                .add_modifier(Modifier::BOLD),
                        ),
                        Span::raw(first.to_string()),
                    ]));
                    for continuation in msg_lines {
                        lines.push(Line::from(format!("    {continuation}")));
                    }
                    has_rendered_any = true;
                    prev_is_compact = false;
                }
            }
        }

        let showing_live_content = self.messages.last().is_some_and(|m| {
            (m.role == Role::Assistant && !m.content.is_empty())
                || m.thinking
                    .as_ref()
                    .is_some_and(|t| t.elapsed_ms.is_none())
        });
        if self.is_streaming
            && self.agent_state == AgentState::Streaming
            && !showing_live_content
        {
            if has_rendered_any && !prev_is_compact {
                lines.push(Line::from(""));
            }
            let mut spans = vec![
                Span::styled(
                    format!("  {} ", self.spinner_frame()),
                    Style::default().fg(Color::Cyan),
                ),
                Span::styled(
                    "Thinking…",
                    Style::default()
                        .fg(MUTED_FG)
                        .add_modifier(Modifier::ITALIC),
                ),
            ];
            if let Some(started) = self.turn_started_at {
                let elapsed = format_elapsed_ms(started.elapsed().as_millis() as u64);
                spans.push(Span::styled(
                    format!("  {elapsed}"),
                    Style::default().fg(DIVIDER_FG),
                ));
            }
            lines.push(Line::from(spans));
        }

        lines.push(Line::from(""));

        let mut visual_row_spans: Vec<(usize, usize)> = Vec::with_capacity(lines.len());
        let mut total_visual_lines = 0usize;
        for line in &lines {
            let h = line_visual_height(line, inner_width);
            visual_row_spans.push((total_visual_lines, h));
            total_visual_lines += h;
        }
        let max_scroll = total_visual_lines
            .saturating_sub(inner_height)
            .min(u16::MAX as usize) as u16;
        self.last_max_scroll.set(max_scroll);
        let effective_scroll = if self.auto_scroll {
            max_scroll
        } else {
            self.scroll.min(max_scroll)
        };

        let mut screen_clickable = Vec::new();
        for (logical_idx, msg_idx) in clickable_logical_lines {
            if let Some(&(v_start, v_height)) = visual_row_spans.get(logical_idx) {
                for offset in 0..v_height {
                    let v_row = v_start + offset;
                    if v_row >= effective_scroll as usize {
                        let rel_y = v_row - effective_scroll as usize;
                        if rel_y < inner_height {
                            screen_clickable.push((content_area.y + rel_y as u16, msg_idx));
                        }
                    }
                }
            }
        }
        *self.clickable_rows.borrow_mut() = screen_clickable;

        let transcript = Paragraph::new(lines)
            .wrap(Wrap { trim: false })
            .scroll((effective_scroll, 0));
        frame.render_widget(transcript, content_area);

        if max_scroll > 0 {
            let mut scrollbar_state =
                ScrollbarState::new(max_scroll as usize + 1).position(effective_scroll as usize);
            let scrollbar = Scrollbar::new(ScrollbarOrientation::VerticalRight)
                .thumb_symbol("┃")
                .track_symbol(Some("│"))
                .begin_symbol(None)
                .end_symbol(None)
                .thumb_style(Style::default().fg(Color::Indexed(248)))
                .track_style(Style::default().fg(Color::Indexed(237)));
            frame.render_stateful_widget(scrollbar, area, &mut scrollbar_state);

            if !self.auto_scroll {
                let badge = " ↓ Scroll to bottom (End) ";
                let badge_w = Span::raw(badge).width() as u16;
                if area.width > badge_w + 2 && area.height > 0 {
                    let badge_area = Rect::new(
                        area.right().saturating_sub(badge_w + 2),
                        area.bottom().saturating_sub(1),
                        badge_w,
                        1,
                    );
                    let pill = Paragraph::new(Line::from(Span::styled(
                        badge,
                        Style::default().fg(Color::Cyan).bg(SELECTED_BG),
                    )));
                    frame.render_widget(Clear, badge_area);
                    frame.render_widget(pill, badge_area);
                }
            }
        }
    }

    fn draw_welcome(&self, frame: &mut Frame, area: Rect) {
        let mut model_spans = Vec::new();
        if !self.is_mock {
            model_spans.push(Span::styled(
                format!("{} · ", self.provider_kind.display_name()),
                Style::default().fg(MUTED_FG),
            ));
        }
        model_spans.push(Span::styled(
            self.model.clone(),
            Style::default().fg(Color::White),
        ));
        if self.is_mock {
            model_spans.push(Span::styled(" [mock]", Style::default().fg(Color::Yellow)));
        } else if model_supports_reasoning(&self.model) {
            let color = if self.reasoning_effort == ReasoningEffort::Off {
                MUTED_FG
            } else {
                Color::Cyan
            };
            model_spans.push(Span::styled(
                format!("  ✦ {}", self.reasoning_effort.short_label()),
                Style::default().fg(color),
            ));
        }

        let mut lines = vec![
            Line::from(Span::styled(
                "◆ ruy",
                Style::default()
                    .fg(Color::Cyan)
                    .add_modifier(Modifier::BOLD),
            )),
            Line::from(model_spans),
        ];
        if !self.workspace_name.is_empty() {
            lines.push(Line::from(Span::styled(
                self.workspace_name.clone(),
                Style::default().fg(MUTED_FG),
            )));
        }
        lines.push(Line::from(""));
        lines.push(Line::from(Span::styled(
            "Type a prompt to start",
            Style::default().fg(Color::Indexed(250)),
        )));
        lines.push(Line::from(vec![
            Span::styled("/", Style::default().fg(Color::Cyan)),
            Span::styled(" for commands  ·  ", Style::default().fg(MUTED_FG)),
            Span::styled("@file", Style::default().fg(Color::Cyan)),
            Span::styled(" to attach", Style::default().fg(MUTED_FG)),
        ]));
        lines.push(Line::from(Span::styled(
            "Mouse wheel or PgUp/PgDn to scroll",
            Style::default().fg(MUTED_FG),
        )));

        let card_height = lines.len() as u16;
        let card_width = 52.min(area.width.saturating_sub(4));
        let y_offset = area.height.saturating_sub(card_height) / 2;
        let card_area = Rect::new(
            area.x + area.width.saturating_sub(card_width) / 2,
            area.y + y_offset,
            card_width,
            card_height.min(area.height),
        );

        let welcome = Paragraph::new(lines).alignment(Alignment::Center);
        frame.render_widget(welcome, card_area);
    }

    fn draw_progress_bar(&self, frame: &mut Frame, area: Rect) {
        if area.width == 0 || area.height == 0 {
            return;
        }

        let max_offset = PROGRESS_TRACK_WIDTH - PROGRESS_BAR_WIDTH;
        let period = max_offset * 2;
        let phase = self.spinner_tick % period;
        let bar_start = if phase <= max_offset {
            phase
        } else {
            period - phase
        };
        let bar_end = bar_start + PROGRESS_BAR_WIDTH;

        let track_style = Style::default().fg(DIVIDER_FG);
        let bar_style = Style::default()
            .fg(Color::Cyan)
            .add_modifier(Modifier::BOLD);

        let awaiting_approval =
            self.pending_approval.is_some() || self.agent_state == AgentState::AwaitingApproval;
        let (phase_label, phase_style) = if awaiting_approval {
            (
                "Awaiting approval…".to_string(),
                Style::default()
                    .fg(Color::Yellow)
                    .add_modifier(Modifier::BOLD),
            )
        } else if self.agent_state == AgentState::ExecutingTools {
            let active_tool = self
                .messages
                .iter()
                .rev()
                .find_map(|m| m.tool.as_ref().filter(|card| card.output.is_none()))
                .map(|card| card.name.as_str());
            let label = match active_tool {
                Some(name) => format!("Running {name}…"),
                None => "Running tools…".to_string(),
            };
            (label, Style::default().fg(Color::Cyan))
        } else if matches!(
            self.messages.last(),
            Some(m) if m.role == Role::Assistant && !m.content.is_empty()
        ) {
            ("Streaming…".to_string(), Style::default().fg(Color::White))
        } else {
            ("Thinking…".to_string(), Style::default().fg(Color::Cyan))
        };

        let elapsed_text = if awaiting_approval {
            None
        } else {
            self.turn_started_at
                .map(|started| format_elapsed_ms(started.elapsed().as_millis() as u64))
        };

        let right_text = "Esc / ^C cancel ";
        let dim = Style::default().fg(MUTED_FG);

        let mut spans = vec![
            Span::raw("  "),
            Span::styled("─".repeat(bar_start), track_style),
            Span::styled("━".repeat(PROGRESS_BAR_WIDTH), bar_style),
            Span::styled("─".repeat(PROGRESS_TRACK_WIDTH - bar_end), track_style),
        ];
        let bar_w: usize = spans.iter().map(Span::width).sum();

        let label_w = Span::raw(phase_label.as_str()).width();
        let elapsed_w = elapsed_text
            .as_deref()
            .map(|e| 1 + Span::raw(e).width())
            .unwrap_or(0);
        let right_w = Span::raw(right_text).width();
        let area_w = area.width as usize;

        if area_w >= bar_w + 2 + label_w + elapsed_w {
            spans.push(Span::raw("  "));
            spans.push(Span::styled(phase_label, phase_style));
            if let Some(elapsed) = elapsed_text {
                spans.push(Span::styled(format!(" {elapsed}"), dim));
            }
            let used = bar_w + 2 + label_w + elapsed_w;
            if area_w >= used + 2 + right_w {
                spans.push(Span::raw(" ".repeat(area_w - used - right_w)));
                spans.push(Span::styled(right_text, dim));
            }
        } else if area_w > bar_w + 2 {
            spans.push(Span::raw("  "));
            spans.push(Span::styled(phase_label, phase_style));
        }

        frame.render_widget(Paragraph::new(Line::from(spans)), area);
    }

    fn draw_input(&self, frame: &mut Frame, area: Rect, input_rows: &[String], scroll_y: usize) {
        let border_color = if self.is_streaming {
            Color::Yellow
        } else {
            Color::Cyan
        };

        let block = Block::default()
            .borders(Borders::ALL)
            .border_type(BorderType::Rounded)
            .border_style(Style::default().fg(border_color));
        let inner = block.inner(area);
        frame.render_widget(block, area);

        if inner.width == 0 || inner.height == 0 {
            return;
        }

        let lines: Vec<Line<'static>> = if self.input.is_empty() {
            vec![Line::from(vec![
                Span::styled(
                    "❯ ",
                    Style::default()
                        .fg(Color::Cyan)
                        .add_modifier(Modifier::BOLD),
                ),
                Span::styled(
                    "Ask anything, / for commands, @file to attach...",
                    Style::default().fg(MUTED_FG),
                ),
            ])]
        } else {
            let visible_rows = inner.height as usize;
            input_rows
                .iter()
                .enumerate()
                .skip(scroll_y)
                .take(visible_rows)
                .map(|(idx, row)| {
                    let prefix = if idx == 0 {
                        Span::styled(
                            "❯ ",
                            Style::default()
                                .fg(border_color)
                                .add_modifier(Modifier::BOLD),
                        )
                    } else {
                        Span::raw("  ")
                    };
                    Line::from(vec![prefix, Span::raw(row.clone())])
                })
                .collect()
        };

        let input_widget = Paragraph::new(lines);
        frame.render_widget(input_widget, inner);
    }

    fn draw_footer(&self, frame: &mut Frame, area: Rect) {
        if area.width == 0 || area.height == 0 {
            return;
        }

        let dim = Style::default().fg(MUTED_FG);
        let mut left_parts = Vec::new();
        if self.prompt_tokens.is_some() || self.completion_tokens.is_some() {
            let p = self.prompt_tokens.unwrap_or(0);
            let c = self.completion_tokens.unwrap_or(0);
            left_parts.push(format!(
                "tok {}/{}",
                format_tokens_compact(p),
                format_tokens_compact(c)
            ));
        }
        if let Some(cost) = self.total_cost_usd {
            left_parts.push(format!("${cost:.4}"));
        }
        if let Some(ttft) = self.ttft_ms {
            left_parts.push(format!("TTFT {ttft}ms"));
        }

        let toast = self.active_copy_toast();
        let (left_text, left_style) = if let Some(msg) = toast {
            (
                format!(" {msg}"),
                Style::default()
                    .fg(Color::Green)
                    .add_modifier(Modifier::BOLD),
            )
        } else {
            let text = if left_parts.is_empty() {
                String::new()
            } else {
                format!(" {}", left_parts.join(" · "))
            };
            (text, Style::default().fg(Color::Indexed(248)))
        };
        let right_text = if self.mouse_capture_enabled {
            "/ commands · @ files · ^Y copy · F2 select · ^O tools · ^C cancel/quit "
        } else {
            "[SELECT] Drag to copy · F2 scroll · ^Y copy · ^C cancel/quit "
        };

        let left_w = Span::raw(left_text.as_str()).width();
        let right_w = Span::raw(right_text).width();
        let area_w = area.width as usize;

        let line = if left_w + right_w < area_w {
            let gap = area_w - left_w - right_w;
            Line::from(vec![
                Span::styled(left_text, left_style),
                Span::raw(" ".repeat(gap)),
                Span::styled(right_text, dim),
            ])
        } else if !left_text.is_empty() {
            Line::from(Span::styled(left_text, left_style))
        } else {
            Line::from(Span::styled(right_text, dim))
        };

        frame.render_widget(Paragraph::new(line), area);
    }

    fn draw_slash_suggestions(
        &self,
        frame: &mut Frame,
        transcript_area: Rect,
        input_area: Rect,
        suggestions: &[&'static SlashCommandSpec],
    ) {
        if input_area.width < 12 || transcript_area.height < 3 {
            return;
        }

        let popup_width = input_area.width.min(72);
        let max_list_rows = transcript_area.height.saturating_sub(3) as usize;
        if max_list_rows == 0 {
            return;
        }
        let list_height = suggestions.len().min(max_list_rows);
        // Borders (2) + list rows + hint row (1).
        let popup_height = (list_height as u16) + 3;
        let popup_y = input_area.y.saturating_sub(popup_height);
        let popup_area = Rect::new(input_area.x, popup_y, popup_width, popup_height);

        frame.render_widget(Clear, popup_area);

        let block = Block::default()
            .borders(Borders::ALL)
            .border_type(BorderType::Rounded)
            .border_style(Style::default().fg(BORDER_MUTED))
            .style(Style::default().bg(POPUP_BG))
            .padding(Padding::horizontal(1));
        let inner = block.inner(popup_area);
        frame.render_widget(block, popup_area);

        if inner.width == 0 || inner.height == 0 {
            return;
        }

        let selected = self.slash_selected.min(suggestions.len() - 1);
        let scroll_offset = if selected >= list_height {
            selected + 1 - list_height
        } else {
            0
        };

        let col_width = 14usize;
        let inner_w = inner.width as usize;
        let mut lines: Vec<Line<'static>> = Vec::with_capacity(list_height + 1);

        for (idx, spec) in suggestions
            .iter()
            .enumerate()
            .skip(scroll_offset)
            .take(list_height)
        {
            let is_selected = idx == selected;
            let row_bg = if is_selected { SELECTED_BG } else { POPUP_BG };
            let row_style = Style::default().bg(row_bg);

            let indicator = if is_selected { "▸ " } else { "  " };
            let cmd_label = format!("{:<width$}", spec.usage, width = col_width);
            let used_w = 2 + Span::raw(cmd_label.as_str()).width();
            let desc_max = inner_w.saturating_sub(used_w);
            let desc = truncate_chars(spec.description, desc_max);
            let fill_w = inner_w.saturating_sub(used_w + Span::raw(desc.as_str()).width());

            let cmd_style = if is_selected {
                row_style.fg(Color::Cyan).add_modifier(Modifier::BOLD)
            } else {
                row_style.fg(Color::Cyan)
            };
            let desc_style = if is_selected {
                row_style.fg(Color::White)
            } else {
                row_style.fg(MUTED_FG)
            };

            let mut spans = vec![
                Span::styled(indicator, cmd_style),
                Span::styled(cmd_label, cmd_style),
                Span::styled(desc, desc_style),
            ];
            if fill_w > 0 {
                spans.push(Span::styled(" ".repeat(fill_w), row_style));
            }
            lines.push(Line::from(spans));
        }

        lines.push(Line::from(Span::styled(
            "Tab: complete · Enter: run · Esc: close",
            Style::default().fg(MUTED_FG).bg(POPUP_BG),
        )));

        frame.render_widget(Paragraph::new(lines), inner);
    }

    fn draw_api_key_modal(&self, frame: &mut Frame) {
        let popup_height = if self.api_key_error.is_some() { 11 } else { 10 };
        let popup_area = centered_rect(72, popup_height, frame.area());

        frame.render_widget(Clear, popup_area);

        let provider_name = self.api_key_provider.display_name();
        let env_var = self.api_key_provider.api_key_env().unwrap_or("API_KEY");
        let block = Block::default()
            .borders(Borders::ALL)
            .border_type(BorderType::Rounded)
            .border_style(Style::default().fg(Color::Cyan))
            .style(Style::default().bg(POPUP_BG))
            .padding(Padding::horizontal(1))
            .title(Span::styled(
                format!(" API Key — {provider_name} "),
                Style::default()
                    .fg(Color::Cyan)
                    .add_modifier(Modifier::BOLD),
            ));
        let inner = block.inner(popup_area);
        frame.render_widget(block, popup_area);

        let masked = "•".repeat(self.api_key_input.chars().count());
        let mut lines = vec![
            Line::from(""),
            Line::from(Span::styled(
                format!("Enter your {provider_name} API key:"),
                Style::default().fg(Color::White),
            )),
            Line::from(Span::styled(
                format!("Env: {env_var} · Tab: cycle provider"),
                Style::default().fg(MUTED_FG),
            )),
            Line::from(""),
            Line::from(vec![
                Span::styled(
                    "❯ ",
                    Style::default()
                        .fg(Color::Cyan)
                        .add_modifier(Modifier::BOLD),
                ),
                Span::styled(masked, Style::default().fg(Color::White)),
            ]),
            Line::from(""),
        ];

        if let Some(err) = &self.api_key_error {
            lines.push(Line::from(Span::styled(
                err.clone(),
                Style::default().fg(Color::Red),
            )));
        }

        lines.push(Line::from(Span::styled(
            "Tab: switch provider · Enter: save & connect · Esc: cancel",
            Style::default().fg(MUTED_FG),
        )));

        let body = Paragraph::new(lines).wrap(Wrap { trim: false });
        frame.render_widget(body, inner);

        if inner.width > 0 && inner.height > 0 {
            let input_len = self.api_key_input.chars().count() as u16;
            let cursor_x = (inner.x + 2 + input_len).min(inner.right().saturating_sub(1));
            let cursor_y = (inner.y + 4).min(inner.bottom().saturating_sub(1));
            frame.set_cursor_position(Position::new(cursor_x, cursor_y));
        }
    }

    fn draw_provider_modal(&self, frame: &mut Frame) {
        let popup_height = (ProviderKind::ALL.len() as u16 + 5)
            .min(frame.area().height.saturating_sub(2).max(10));
        let popup_area = centered_rect(76, popup_height, frame.area());

        frame.render_widget(Clear, popup_area);

        let block = Block::default()
            .borders(Borders::ALL)
            .border_type(BorderType::Rounded)
            .border_style(Style::default().fg(Color::Cyan))
            .style(Style::default().bg(POPUP_BG))
            .padding(Padding::horizontal(1))
            .title(Span::styled(
                " Select Provider ",
                Style::default()
                    .fg(Color::Cyan)
                    .add_modifier(Modifier::BOLD),
            ));
        let inner = block.inner(popup_area);
        frame.render_widget(block, popup_area);

        if inner.width == 0 || inner.height == 0 {
            return;
        }

        let inner_w = inner.width as usize;
        let selected = self
            .provider_selected
            .min(ProviderKind::ALL.len().saturating_sub(1));
        let mut lines = vec![Line::from(Span::styled(
            "Choose an LLM provider (unconfigured providers prompt for API key):",
            Style::default().fg(MUTED_FG),
        ))];

        for (idx, kind) in ProviderKind::ALL.iter().enumerate() {
            let is_selected = idx == selected;
            let is_active = !self.is_mock && *kind == self.provider_kind;
            let configured = kind.is_configured();
            let row_bg = if is_selected { SELECTED_BG } else { POPUP_BG };
            let row_style = Style::default().bg(row_bg);

            let prefix = if is_selected { "▸ " } else { "  " };
            let name_col = format!("{:<16}", kind.display_name());
            let (status_text, status_color) = if *kind == ProviderKind::Ollama {
                if configured || is_active {
                    ("● local", Color::Green)
                } else {
                    ("○ local (no key)", Color::Cyan)
                }
            } else if configured {
                ("● configured", Color::Green)
            } else {
                ("○ key needed", MUTED_FG)
            };
            let active_tag = if is_active { "  (active)" } else { "" };

            let used = 2
                + Span::raw(name_col.as_str()).width()
                + Span::raw(status_text).width()
                + Span::raw(active_tag).width();
            let fill = inner_w.saturating_sub(used);

            let mut spans = vec![
                Span::styled(
                    prefix,
                    if is_selected {
                        row_style.fg(Color::Cyan).add_modifier(Modifier::BOLD)
                    } else {
                        row_style
                    },
                ),
                Span::styled(
                    name_col,
                    if is_selected {
                        row_style.fg(Color::White).add_modifier(Modifier::BOLD)
                    } else {
                        row_style.fg(Color::Indexed(250))
                    },
                ),
                Span::styled(status_text, row_style.fg(status_color)),
            ];
            if is_active {
                spans.push(Span::styled(active_tag, row_style.fg(Color::White)));
            }
            if fill > 0 {
                spans.push(Span::styled(" ".repeat(fill), row_style));
            }
            lines.push(Line::from(spans));
        }

        lines.push(Line::from(""));
        lines.push(Line::from(Span::styled(
            "Up/Down: navigate · Enter: select · Esc: cancel",
            Style::default().fg(MUTED_FG),
        )));

        frame.render_widget(Paragraph::new(lines), inner);
    }

    fn draw_reasoning_modal(&self, frame: &mut Frame) {
        let popup_height = (ReasoningEffort::ALL.len() as u16 + 7)
            .min(frame.area().height.saturating_sub(2).max(9));
        let popup_area = centered_rect(68, popup_height, frame.area());

        frame.render_widget(Clear, popup_area);

        let block = Block::default()
            .borders(Borders::ALL)
            .border_type(BorderType::Rounded)
            .border_style(Style::default().fg(Color::Cyan))
            .style(Style::default().bg(POPUP_BG))
            .padding(Padding::horizontal(1))
            .title(Span::styled(
                " Reasoning Effort ",
                Style::default()
                    .fg(Color::Cyan)
                    .add_modifier(Modifier::BOLD),
            ));
        let inner = block.inner(popup_area);
        frame.render_widget(block, popup_area);

        if inner.width == 0 || inner.height == 0 {
            return;
        }

        let inner_w = inner.width as usize;
        let supported = model_supports_reasoning(&self.model);
        let subtitle = if supported {
            format!("✦ {} supports extended reasoning", self.model)
        } else {
            format!("{} is not detected as a reasoning model (saved for future models)", self.model)
        };
        let mut lines = vec![
            Line::from(Span::styled(
                truncate_chars(&subtitle, inner_w),
                Style::default().fg(if supported { Color::Cyan } else { Color::Yellow }),
            )),
            Line::from(""),
        ];

        let selected = self
            .reasoning_selected
            .min(ReasoningEffort::ALL.len().saturating_sub(1));
        for (idx, effort) in ReasoningEffort::ALL.iter().enumerate() {
            let is_selected = idx == selected;
            let is_active = *effort == self.reasoning_effort;
            let row_bg = if is_selected { SELECTED_BG } else { POPUP_BG };
            let row_style = Style::default().bg(row_bg);

            let prefix = if is_selected { "▸ " } else { "  " };
            let label = format!("{:<8}", effort.display_name());
            let detail = match effort.anthropic_budget_tokens() {
                Some(budget) => format!("budget {budget} tokens (Anthropic) / {}", effort.as_str()),
                None => "disable extended thinking".to_string(),
            };
            let active_tag = if is_active { "  ● active" } else { "" };
            let used = 2
                + Span::raw(label.as_str()).width()
                + Span::raw(detail.as_str()).width()
                + Span::raw(active_tag).width();
            let fill = inner_w.saturating_sub(used);

            let mut spans = vec![
                Span::styled(
                    prefix,
                    if is_selected {
                        row_style.fg(Color::Cyan).add_modifier(Modifier::BOLD)
                    } else {
                        row_style
                    },
                ),
                Span::styled(
                    label,
                    if is_selected {
                        row_style.fg(Color::White).add_modifier(Modifier::BOLD)
                    } else {
                        row_style.fg(Color::Indexed(250))
                    },
                ),
                Span::styled(detail, row_style.fg(MUTED_FG)),
            ];
            if is_active {
                spans.push(Span::styled(active_tag, row_style.fg(Color::Green)));
            }
            if fill > 0 {
                spans.push(Span::styled(" ".repeat(fill), row_style));
            }
            lines.push(Line::from(spans));
        }

        lines.push(Line::from(""));
        lines.push(Line::from(Span::styled(
            "Up/Down: navigate · Enter: apply · Esc: cancel",
            Style::default().fg(MUTED_FG),
        )));

        frame.render_widget(Paragraph::new(lines), inner);
    }

    fn draw_model_modal(&self, frame: &mut Frame) {
        let popup_height = 18.min(frame.area().height.saturating_sub(2).max(10));
        let popup_area = centered_rect(76, popup_height, frame.area());

        frame.render_widget(Clear, popup_area);

        let block = Block::default()
            .borders(Borders::ALL)
            .border_type(BorderType::Rounded)
            .border_style(Style::default().fg(Color::Cyan))
            .style(Style::default().bg(POPUP_BG))
            .padding(Padding::horizontal(1))
            .title(Span::styled(
                " Select Model ",
                Style::default()
                    .fg(Color::Cyan)
                    .add_modifier(Modifier::BOLD),
            ));
        let inner = block.inner(popup_area);
        frame.render_widget(block, popup_area);

        if inner.width == 0 || inner.height == 0 {
            return;
        }

        let inner_w = inner.width as usize;
        let filter_label = "❯ ";
        let mut lines = vec![Line::from(vec![
            Span::styled(
                filter_label,
                Style::default()
                    .fg(Color::Cyan)
                    .add_modifier(Modifier::BOLD),
            ),
            if self.model_filter.is_empty() {
                Span::styled(
                    "Filter models or type custom id...",
                    Style::default().fg(MUTED_FG),
                )
            } else {
                Span::styled(
                    self.model_filter.clone(),
                    Style::default().fg(Color::White),
                )
            },
        ])];

        let filtered = self.filtered_models();
        if self.model_loading {
            lines.push(Line::from(Span::styled(
                format!(
                    "{} Loading available models…",
                    self.spinner_frame()
                ),
                Style::default().fg(Color::Cyan),
            )));
        } else {
            lines.push(Line::from(Span::styled(
                format!("{} / {} models", filtered.len(), self.model_list.len()),
                Style::default().fg(MUTED_FG),
            )));
        }

        let error_rows = u16::from(self.model_error.is_some());
        let reserved_rows = 2 + 1 + error_rows;
        let list_height = inner.height.saturating_sub(reserved_rows) as usize;

        let mut rendered_rows = 0usize;
        let mut scroll_offset = 0usize;

        if filtered.is_empty() {
            let typed = self.model_filter.trim();
            if !typed.is_empty() && list_height > 0 {
                lines.push(Line::from(Span::styled(
                    format!("▸ Use custom model '{typed}'"),
                    Style::default()
                        .fg(Color::Yellow)
                        .bg(SELECTED_BG)
                        .add_modifier(Modifier::BOLD),
                )));
                rendered_rows = 1;
            } else if list_height > 0 {
                lines.push(Line::from(Span::styled(
                    "No models available.",
                    Style::default().fg(MUTED_FG),
                )));
                rendered_rows = 1;
            }
        } else if list_height > 0 {
            let selected = self.model_selected.min(filtered.len() - 1);
            scroll_offset = if selected >= list_height {
                selected + 1 - list_height
            } else {
                0
            };

            for (idx, model) in filtered
                .iter()
                .enumerate()
                .skip(scroll_offset)
                .take(list_height)
            {
                let is_selected = idx == selected;
                let is_active = *model == self.model;
                let is_reasoning = model_supports_reasoning(model);
                let row_bg = if is_selected { SELECTED_BG } else { POPUP_BG };
                let row_style = Style::default().bg(row_bg);

                let prefix = if is_selected { "▸ " } else { "  " };
                let reasoning_badge = if is_reasoning { " ✦" } else { "" };
                let active_tag = if is_active { "  ● active" } else { "" };
                let model_text = truncate_chars(
                    model,
                    inner_w.saturating_sub(
                        2 + Span::raw(reasoning_badge).width() + Span::raw(active_tag).width() + 1,
                    ),
                );
                let used = 2
                    + Span::raw(model_text.as_str()).width()
                    + Span::raw(reasoning_badge).width()
                    + Span::raw(active_tag).width();
                let fill = inner_w.saturating_sub(used);

                let prefix_style = if is_selected {
                    row_style.fg(Color::Cyan).add_modifier(Modifier::BOLD)
                } else {
                    row_style
                };
                let model_style = if is_selected {
                    row_style.fg(Color::White).add_modifier(Modifier::BOLD)
                } else {
                    row_style.fg(Color::Indexed(250))
                };

                let mut spans = vec![
                    Span::styled(prefix, prefix_style),
                    Span::styled(model_text, model_style),
                ];
                if is_reasoning {
                    spans.push(Span::styled(reasoning_badge, row_style.fg(Color::Cyan)));
                }
                if is_active {
                    spans.push(Span::styled(active_tag, row_style.fg(Color::Green)));
                }
                if fill > 0 {
                    spans.push(Span::styled(" ".repeat(fill), row_style));
                }
                lines.push(Line::from(spans));
                rendered_rows += 1;
            }
        }

        while rendered_rows < list_height {
            lines.push(Line::from(""));
            rendered_rows += 1;
        }

        if let Some(err) = &self.model_error {
            lines.push(Line::from(Span::styled(
                truncate_chars(err, inner_w),
                Style::default().fg(Color::Red),
            )));
        }

        lines.push(Line::from(Span::styled(
            "Up/Down: navigate · Enter: select · Esc: cancel · ✦ = reasoning model",
            Style::default().fg(MUTED_FG),
        )));

        let body = Paragraph::new(lines);
        frame.render_widget(body, inner);

        if filtered.len() > list_height && list_height > 0 {
            let max_offset = filtered.len().saturating_sub(list_height);
            let mut sb_state =
                ScrollbarState::new(max_offset + 1).position(scroll_offset.min(max_offset));
            let sb_area = Rect::new(
                popup_area.x,
                inner.y + 2,
                popup_area.width,
                list_height as u16,
            );
            let scrollbar = Scrollbar::new(ScrollbarOrientation::VerticalRight)
                .thumb_symbol("┃")
                .track_symbol(Some("│"))
                .begin_symbol(None)
                .end_symbol(None)
                .thumb_style(Style::default().fg(Color::Indexed(248)))
                .track_style(Style::default().fg(Color::Indexed(237)));
            frame.render_stateful_widget(scrollbar, sb_area, &mut sb_state);
        }

        let filter_len = (2 + self.model_filter.chars().count()) as u16;
        let cursor_x = (inner.x + filter_len).min(inner.right().saturating_sub(1));
        let cursor_y = inner.y.min(inner.bottom().saturating_sub(1));
        frame.set_cursor_position(Position::new(cursor_x, cursor_y));
    }

    fn draw_approval_modal(&self, frame: &mut Frame, approval: &PendingApproval) {
        let (border_color, badge_label, badge_color) = match approval.risk {
            RiskLevel::Dangerous => (Color::Red, " DANGEROUS ", Color::Red),
            RiskLevel::Write => (Color::Yellow, " WRITE ", Color::Yellow),
            RiskLevel::Execute => (Color::Yellow, " EXECUTE ", Color::Yellow),
            RiskLevel::ReadOnly => (Color::Cyan, " READ-ONLY ", Color::Cyan),
        };

        let arg_lines = format_approval_arguments(&approval.tool_name, &approval.arguments);
        // Header + blank + arg lines + blank + 3 options + blank + hints + 2 borders.
        let desired_height = (1 + 1 + arg_lines.len() + 1 + 3 + 1 + 1 + 2) as u16;
        let max_height = frame.area().height.saturating_sub(2).max(10);
        let popup_area = centered_rect(80, desired_height.min(max_height), frame.area());

        frame.render_widget(Clear, popup_area);

        let block = Block::default()
            .borders(Borders::ALL)
            .border_type(BorderType::Rounded)
            .border_style(Style::default().fg(border_color))
            .style(Style::default().bg(POPUP_BG))
            .padding(Padding::horizontal(1))
            .title(Span::styled(
                " Approval Required ",
                Style::default()
                    .fg(border_color)
                    .add_modifier(Modifier::BOLD),
            ));
        let inner = block.inner(popup_area);
        frame.render_widget(block, popup_area);

        let inner_w = inner.width as usize;
        let mut lines = vec![
            Line::from(vec![
                Span::styled("Tool: ", Style::default().fg(MUTED_FG)),
                Span::styled(
                    approval.tool_name.clone(),
                    Style::default()
                        .fg(Color::White)
                        .add_modifier(Modifier::BOLD),
                ),
                Span::raw("  "),
                Span::styled(
                    badge_label,
                    Style::default()
                        .fg(badge_color)
                        .bg(SELECTED_BG)
                        .add_modifier(Modifier::BOLD),
                ),
            ]),
            Line::from(""),
        ];

        for line in arg_lines {
            lines.push(Line::from(vec![
                Span::styled("│ ", Style::default().fg(DIVIDER_FG)),
                Span::styled(line, Style::default().fg(Color::Indexed(250))),
            ]));
        }

        lines.push(Line::from(""));

        let session_enabled = approval.allow_session_enabled();
        let options: [(&str, bool, Color); 3] = [
            ("Allow once", true, Color::Green),
            (
                if session_enabled {
                    "Allow for session"
                } else {
                    "Allow for session (disabled for dangerous calls)"
                },
                session_enabled,
                Color::Yellow,
            ),
            ("Deny", true, Color::Red),
        ];

        for (idx, (label, enabled, accent)) in options.iter().enumerate() {
            let is_selected = idx == approval.selected && *enabled;
            let row_bg = if is_selected { SELECTED_BG } else { POPUP_BG };
            let row_style = Style::default().bg(row_bg);
            let prefix = if is_selected { "▸ " } else { "  " };
            let style = if !*enabled {
                row_style.fg(MUTED_FG)
            } else if is_selected {
                row_style.fg(*accent).add_modifier(Modifier::BOLD)
            } else {
                row_style.fg(Color::White)
            };
            let text = format!("{prefix}{label}");
            let fill = inner_w.saturating_sub(Span::raw(text.as_str()).width());
            let mut spans = vec![Span::styled(text, style)];
            if fill > 0 {
                spans.push(Span::styled(" ".repeat(fill), row_style));
            }
            lines.push(Line::from(spans));
        }

        lines.push(Line::from(""));
        lines.push(Line::from(Span::styled(
            "y/1: Allow once · a/2: Allow session · n/3/Esc: Deny · Up/Down + Enter",
            Style::default().fg(MUTED_FG),
        )));

        let body = Paragraph::new(lines).wrap(Wrap { trim: false });
        frame.render_widget(body, inner);
    }

    fn draw_sessions_modal(&self, frame: &mut Frame) {
        let popup_height = 18.min(frame.area().height.saturating_sub(2).max(10));
        let popup_area = centered_rect(80, popup_height, frame.area());

        frame.render_widget(Clear, popup_area);

        let block = Block::default()
            .borders(Borders::ALL)
            .border_type(BorderType::Rounded)
            .border_style(Style::default().fg(Color::Cyan))
            .style(Style::default().bg(POPUP_BG))
            .padding(Padding::horizontal(1))
            .title(Span::styled(
                " Sessions ",
                Style::default()
                    .fg(Color::Cyan)
                    .add_modifier(Modifier::BOLD),
            ));
        let inner = block.inner(popup_area);
        frame.render_widget(block, popup_area);

        if inner.width == 0 || inner.height == 0 {
            return;
        }

        let inner_w = inner.width as usize;
        let mut lines = vec![Line::from(Span::styled(
            format!("{} saved session(s)", self.session_list.len()),
            Style::default().fg(MUTED_FG),
        ))];

        let list_height = inner.height.saturating_sub(2) as usize;
        let mut rendered_rows = 0usize;
        let mut scroll_offset = 0usize;

        if self.session_list.is_empty() {
            if list_height > 0 {
                lines.push(Line::from(Span::styled(
                    "No saved sessions yet.",
                    Style::default().fg(MUTED_FG),
                )));
                rendered_rows = 1;
            }
        } else if list_height > 0 {
            let selected = self.session_selected.min(self.session_list.len() - 1);
            scroll_offset = if selected >= list_height {
                selected + 1 - list_height
            } else {
                0
            };

            for (idx, sess) in self
                .session_list
                .iter()
                .enumerate()
                .skip(scroll_offset)
                .take(list_height)
            {
                let is_selected = idx == selected;
                let row_bg = if is_selected { SELECTED_BG } else { POPUP_BG };
                let row_style = Style::default().bg(row_bg);

                let prefix = if is_selected { "▸ " } else { "  " };
                let meta = format!("  ({} · {} msgs)", sess.model, sess.message_count);
                let max_title = inner_w.saturating_sub(2 + Span::raw(meta.as_str()).width()).max(12);
                let title = truncate_chars(&sess.title, max_title);
                let used = 2
                    + Span::raw(title.as_str()).width()
                    + Span::raw(meta.as_str()).width();
                let fill = inner_w.saturating_sub(used);

                let prefix_style = if is_selected {
                    row_style.fg(Color::Cyan).add_modifier(Modifier::BOLD)
                } else {
                    row_style
                };
                let title_style = if is_selected {
                    row_style.fg(Color::White).add_modifier(Modifier::BOLD)
                } else {
                    row_style.fg(Color::Indexed(250))
                };
                let meta_style = row_style.fg(MUTED_FG);

                let mut spans = vec![
                    Span::styled(prefix, prefix_style),
                    Span::styled(title, title_style),
                    Span::styled(meta, meta_style),
                ];
                if fill > 0 {
                    spans.push(Span::styled(" ".repeat(fill), row_style));
                }
                lines.push(Line::from(spans));
                rendered_rows += 1;
            }
        }

        while rendered_rows < list_height {
            lines.push(Line::from(""));
            rendered_rows += 1;
        }

        lines.push(Line::from(Span::styled(
            "Up/Down or scroll: navigate · Enter: resume · Esc: cancel",
            Style::default().fg(MUTED_FG),
        )));

        let body = Paragraph::new(lines);
        frame.render_widget(body, inner);

        if self.session_list.len() > list_height && list_height > 0 {
            let max_offset = self.session_list.len().saturating_sub(list_height);
            let mut sb_state =
                ScrollbarState::new(max_offset + 1).position(scroll_offset.min(max_offset));
            let sb_area = Rect::new(
                popup_area.x,
                inner.y + 1,
                popup_area.width,
                list_height as u16,
            );
            let scrollbar = Scrollbar::new(ScrollbarOrientation::VerticalRight)
                .thumb_symbol("┃")
                .track_symbol(Some("│"))
                .begin_symbol(None)
                .end_symbol(None)
                .thumb_style(Style::default().fg(Color::Indexed(248)))
                .track_style(Style::default().fg(Color::Indexed(237)));
            frame.render_stateful_widget(scrollbar, sb_area, &mut sb_state);
        }
    }
}

fn format_tokens_compact(n: u64) -> String {
    if n >= 1_000_000 {
        format!("{:.1}m", n as f64 / 1_000_000.0)
    } else if n >= 1_000 {
        format!("{:.1}k", n as f64 / 1_000.0)
    } else {
        n.to_string()
    }
}

fn char_to_byte_idx(s: &str, char_idx: usize) -> usize {
    s.char_indices()
        .nth(char_idx)
        .map(|(byte_idx, _)| byte_idx)
        .unwrap_or(s.len())
}

fn is_word_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

fn trim_front_to_max_bytes(s: &mut String, max_bytes: usize) {
    if s.len() <= max_bytes {
        return;
    }
    let mut start = s.len() - max_bytes;
    while start < s.len() && !s.is_char_boundary(start) {
        start += 1;
    }
    s.drain(..start);
}

fn input_scroll_y(total_rows: usize, visible_rows: usize, cursor_row: usize) -> usize {
    if total_rows <= visible_rows || visible_rows == 0 {
        return 0;
    }
    let max_scroll = total_rows - visible_rows;
    max_scroll
        .min(cursor_row)
        .max(cursor_row.saturating_add(1).saturating_sub(visible_rows))
        .min(max_scroll)
}

/// Wraps input text into visual lines of at most `max_width` display columns,
/// returning `(rows, cursor_row, cursor_col)` for the end of the input.
#[cfg(test)]
fn wrap_input_lines(input: &str, max_width: usize) -> (Vec<String>, u16, u16) {
    wrap_input_lines_with_cursor(input, max_width, input.chars().count())
}

/// Wraps input text into visual lines of at most `max_width` display columns,
/// returning `(rows, cursor_row, cursor_col)` for the given 0-based character cursor index.
fn wrap_input_lines_with_cursor(
    input: &str,
    max_width: usize,
    cursor_char_idx: usize,
) -> (Vec<String>, u16, u16) {
    let max_width = max_width.max(1);
    let mut rows: Vec<String> = Vec::new();
    let mut current = String::new();
    let mut current_w = 0usize;
    let mut char_pos = 0usize;
    let mut cursor_pos: Option<(u16, u16)> = None;

    let raw_lines: Vec<&str> = input.split('\n').collect();
    for (line_idx, raw_line) in raw_lines.iter().enumerate() {
        for ch in raw_line.chars() {
            let mut buf = [0u8; 4];
            let ch_str: &str = ch.encode_utf8(&mut buf);
            let ch_w = Span::raw(ch_str).width();
            if current_w > 0 && current_w + ch_w > max_width {
                rows.push(std::mem::take(&mut current));
                current_w = 0;
            }
            if cursor_pos.is_none() && char_pos == cursor_char_idx {
                cursor_pos = Some((rows.len() as u16, current_w as u16));
            }
            current.push(ch);
            current_w += ch_w;
            char_pos += 1;
        }
        if cursor_pos.is_none() && char_pos == cursor_char_idx {
            cursor_pos = Some((rows.len() as u16, current_w as u16));
        }
        rows.push(std::mem::take(&mut current));
        current_w = 0;
        if line_idx + 1 < raw_lines.len() {
            char_pos += 1;
        }
    }

    if rows.is_empty() {
        rows.push(String::new());
    }

    let (cursor_row, cursor_col) = cursor_pos.unwrap_or_else(|| {
        let row = rows.len().saturating_sub(1) as u16;
        let col = rows
            .last()
            .map(|r| Span::raw(r.as_str()).width())
            .unwrap_or(0) as u16;
        (row, col)
    });
    (rows, cursor_row, cursor_col)
}

fn line_visual_height(line: &Line<'_>, width: usize) -> usize {
    if width == 0 {
        return 1;
    }
    Paragraph::new(line.clone())
        .wrap(Wrap { trim: false })
        .line_count(width.min(u16::MAX as usize) as u16)
        .max(1)
}

fn format_approval_arguments(tool_name: &str, arguments: &str) -> Vec<String> {
    const MAX_LINES: usize = 8;
    const MAX_LINE_CHARS: usize = 68;

    let raw = if let Ok(value) = serde_json::from_str::<serde_json::Value>(arguments) {
        if tool_name == "bash"
            && let Some(cmd) = value.get("command").and_then(|v| v.as_str())
        {
            cmd.to_string()
        } else {
            serde_json::to_string_pretty(&value).unwrap_or_else(|_| arguments.to_string())
        }
    } else {
        arguments.to_string()
    };

    let all_lines: Vec<&str> = raw.lines().collect();
    if all_lines.is_empty() {
        return vec!["(no arguments)".into()];
    }

    let mut out: Vec<String> = all_lines
        .iter()
        .take(MAX_LINES)
        .map(|l| truncate_chars(l, MAX_LINE_CHARS))
        .collect();
    if all_lines.len() > MAX_LINES {
        out.push(format!("... ({} more lines)", all_lines.len() - MAX_LINES));
    }
    out
}

fn centered_rect(max_width: u16, height: u16, area: Rect) -> Rect {
    let w = max_width.min(area.width);
    let h = height.min(area.height);
    let x = area.x + area.width.saturating_sub(w) / 2;
    let y = area.y + area.height.saturating_sub(h) / 2;
    Rect::new(x, y, w, h)
}

fn format_elapsed_ms(ms: u64) -> String {
    format!("{:.1}s", ms as f64 / 1000.0)
}

fn render_thinking_block(
    thinking: &ThinkingBlock,
    spinner: &str,
    lines: &mut Vec<Line<'static>>,
) {
    let muted_italic = Style::default()
        .fg(MUTED_FG)
        .add_modifier(Modifier::ITALIC);
    let rail = Span::styled("  │ ", Style::default().fg(DIVIDER_FG));

    if let Some(elapsed_ms) = thinking.elapsed_ms {
        let elapsed = format_elapsed_ms(elapsed_ms);
        let (arrow, arrow_color) = if thinking.collapsed {
            ("▸", MUTED_FG)
        } else {
            ("▾", Color::Cyan)
        };
        let mut header_spans = vec![
            Span::styled(format!("  {arrow} "), Style::default().fg(arrow_color)),
            Span::styled(format!("Thought for {elapsed}"), muted_italic),
        ];
        if thinking.collapsed {
            header_spans.push(Span::styled(
                "  · click or ^T",
                Style::default().fg(DIVIDER_FG),
            ));
        }
        lines.push(Line::from(header_spans));

        if !thinking.collapsed {
            let all_lines: Vec<&str> = thinking.content.lines().collect();
            for line in all_lines.iter().take(MAX_EXPANDED_TOOL_LINES) {
                lines.push(Line::from(vec![
                    rail.clone(),
                    Span::styled((*line).to_string(), muted_italic),
                ]));
            }
            if all_lines.len() > MAX_EXPANDED_TOOL_LINES {
                let remaining = all_lines.len() - MAX_EXPANDED_TOOL_LINES;
                lines.push(Line::from(vec![
                    rail,
                    Span::styled(format!("… {remaining} more lines"), muted_italic),
                ]));
            }
        }
    } else {
        let mut header_spans = vec![
            Span::styled(format!("  {spinner} "), Style::default().fg(Color::Cyan)),
            Span::styled("Thinking…", muted_italic),
        ];
        if let Some(started) = thinking.started_at {
            let elapsed = format_elapsed_ms(started.elapsed().as_millis() as u64);
            header_spans.push(Span::styled(
                format!("  {elapsed}"),
                Style::default().fg(DIVIDER_FG),
            ));
        }
        lines.push(Line::from(header_spans));

        if !thinking.collapsed {
            let all_lines: Vec<&str> = thinking.content.lines().collect();
            let start = all_lines.len().saturating_sub(MAX_LIVE_THINKING_LINES);
            for line in &all_lines[start..] {
                lines.push(Line::from(vec![
                    rail.clone(),
                    Span::styled((*line).to_string(), muted_italic),
                ]));
            }
        }
    }
}

fn render_tool_card(card: &ToolCard, spinner: &str, lines: &mut Vec<Line<'static>>) {
    let (status_icon, status_color) = if card.output.is_none() {
        (spinner, Color::Cyan)
    } else if card.is_error {
        ("✕", Color::Red)
    } else {
        ("●", Color::Green)
    };

    let target = format_tool_target(&card.name, &card.arguments);
    let mut header_spans = vec![
        Span::styled(
            format!("  {status_icon} "),
            Style::default().fg(status_color),
        ),
        Span::styled(
            card.name.clone(),
            Style::default()
                .fg(Color::Magenta)
                .add_modifier(Modifier::BOLD),
        ),
    ];

    if !target.is_empty() {
        header_spans.push(Span::styled(
            format!("  {target}"),
            Style::default().fg(Color::Indexed(250)),
        ));
    }

    let is_diff = card.name == "edit_file"
        && !card.is_error
        && card.output.as_deref().is_some_and(|o| o.contains("@@ "));

    if let Some(output) = &card.output {
        if is_diff {
            let (added, removed) = diff_stats(output);
            header_spans.push(Span::raw("  "));
            header_spans.push(Span::styled(
                format!("+{added}"),
                Style::default().fg(Color::Green),
            ));
            header_spans.push(Span::raw(" "));
            header_spans.push(Span::styled(
                format!("-{removed}"),
                Style::default().fg(Color::Red),
            ));
        } else if card.name == "bash" && card.is_error
            && let Some(code) = parse_exit_code(output)
        {
            header_spans.push(Span::styled(
                format!("  · exit {code}"),
                Style::default().fg(Color::Red),
            ));
        } else {
            let line_count = output.lines().count();
            let unit = if line_count == 1 { "line" } else { "lines" };
            header_spans.push(Span::styled(
                format!("  · {line_count} {unit}"),
                Style::default().fg(MUTED_FG),
            ));
        }

        let (chevron, chevron_color) = if card.collapsed {
            ("  ▸", MUTED_FG)
        } else {
            ("  ▾", Color::Cyan)
        };
        header_spans.push(Span::styled(chevron, Style::default().fg(chevron_color)));
    } else {
        header_spans.push(Span::styled(
            "  running…",
            Style::default()
                .fg(MUTED_FG)
                .add_modifier(Modifier::ITALIC),
        ));
    }

    lines.push(Line::from(header_spans));

    let rail = Span::styled("  │ ", Style::default().fg(DIVIDER_FG));

    if card.output.is_none() {
        if !card.collapsed
            && card.name == "bash"
            && let Some(cmd) = extract_bash_command(&card.arguments)
        {
            lines.push(Line::from(vec![
                rail.clone(),
                Span::styled(
                    "$ ",
                    Style::default()
                        .fg(Color::Cyan)
                        .add_modifier(Modifier::BOLD),
                ),
                Span::styled(
                    cmd.replace('\n', " "),
                    Style::default()
                        .fg(Color::White)
                        .add_modifier(Modifier::BOLD),
                ),
            ]));
        }
        if !card.live_output.is_empty() {
            let non_empty: Vec<&str> = card
                .live_output
                .lines()
                .filter(|l| !l.trim().is_empty())
                .collect();
            let start = non_empty.len().saturating_sub(MAX_LIVE_TOOL_OUTPUT_LINES);
            for line in &non_empty[start..] {
                lines.push(Line::from(vec![
                    rail.clone(),
                    Span::styled((*line).to_string(), Style::default().fg(Color::Gray)),
                ]));
            }
        }
        return;
    }

    if card.collapsed {
        return;
    }

    if card.name == "bash"
        && let Some(cmd) = extract_bash_command(&card.arguments)
    {
        lines.push(Line::from(vec![
            rail.clone(),
            Span::styled(
                "$ ",
                Style::default()
                    .fg(Color::Cyan)
                    .add_modifier(Modifier::BOLD),
            ),
            Span::styled(
                cmd.replace('\n', " "),
                Style::default()
                    .fg(Color::White)
                    .add_modifier(Modifier::BOLD),
            ),
        ]));
    }

    if let Some(output) = &card.output {
        let all_lines: Vec<&str> = output.lines().collect();
        for line in all_lines.iter().take(MAX_EXPANDED_TOOL_LINES) {
            let style = if is_diff {
                diff_line_style(line)
            } else if card.is_error {
                Style::default().fg(Color::Red)
            } else {
                Style::default().fg(Color::Gray)
            };
            lines.push(Line::from(vec![
                rail.clone(),
                Span::styled((*line).to_string(), style),
            ]));
        }
        if all_lines.len() > MAX_EXPANDED_TOOL_LINES {
            let remaining = all_lines.len() - MAX_EXPANDED_TOOL_LINES;
            lines.push(Line::from(vec![
                rail,
                Span::styled(
                    format!("… {remaining} more lines"),
                    Style::default()
                        .fg(MUTED_FG)
                        .add_modifier(Modifier::ITALIC),
                ),
            ]));
        }
    }
}

fn diff_stats(output: &str) -> (usize, usize) {
    let mut added = 0usize;
    let mut removed = 0usize;
    for line in output.lines() {
        if line.starts_with('+') && !line.starts_with("+++") {
            added += 1;
        } else if line.starts_with('-') && !line.starts_with("---") {
            removed += 1;
        }
    }
    (added, removed)
}

fn parse_exit_code(output: &str) -> Option<i32> {
    for line in output.lines().take(3) {
        if let Some(rest) = line.strip_prefix("exit_code:") {
            return rest.trim().parse::<i32>().ok();
        }
    }
    None
}

fn extract_bash_command(arguments: &str) -> Option<String> {
    let value = serde_json::from_str::<serde_json::Value>(arguments).ok()?;
    value
        .get("command")
        .and_then(|v| v.as_str())
        .map(ToString::to_string)
}

fn diff_line_style(line: &str) -> Style {
    if line.starts_with("--- ") || line.starts_with("+++ ") {
        Style::default().fg(MUTED_FG)
    } else if line.starts_with("@@ ") {
        Style::default().fg(Color::Cyan)
    } else if line.starts_with('+') {
        Style::default().fg(Color::Green).bg(DIFF_ADD_BG)
    } else if line.starts_with('-') {
        Style::default().fg(Color::Red).bg(DIFF_DEL_BG)
    } else {
        Style::default().fg(Color::Gray)
    }
}

fn format_tool_target(name: &str, arguments: &str) -> String {
    if let Ok(value) = serde_json::from_str::<serde_json::Value>(arguments) {
        match name {
            "read_file" => {
                if let Some(path) = value.get("path").and_then(|v| v.as_str()) {
                    let start = value.get("start_line").and_then(|v| v.as_u64());
                    let end = value.get("end_line").and_then(|v| v.as_u64());
                    let formatted = match (start, end) {
                        (Some(s), Some(e)) => format!("{path}:{s}-{e}"),
                        (Some(s), None) => format!("{path}:{s}-"),
                        (None, Some(e)) => format!("{path}:1-{e}"),
                        (None, None) => path.to_string(),
                    };
                    return truncate_chars(&formatted, 60);
                }
            }
            "edit_file" | "write_file" => {
                if let Some(path) = value.get("path").and_then(|v| v.as_str()) {
                    return truncate_chars(path, 60);
                }
            }
            "list_dir" => {
                let path = value
                    .get("path")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.is_empty())
                    .unwrap_or(".");
                return truncate_chars(path, 60);
            }
            "search" => {
                let pat = value.get("pattern").and_then(|v| v.as_str()).unwrap_or("");
                if let Some(path) = value.get("path").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
                    return truncate_chars(&format!("/\"{pat}\" in {path}"), 60);
                }
                return truncate_chars(&format!("/\"{pat}\""), 60);
            }
            "bash" => {
                if let Some(cmd) = value.get("command").and_then(|v| v.as_str()) {
                    let single_line = cmd.replace('\n', " ");
                    return truncate_chars(&format!("$ {single_line}"), 60);
                }
            }
            _ => {}
        }
    }
    truncate_chars(&arguments.replace('\n', " "), 60)
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    let mut chars = s.chars();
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

    #[test]
    fn open_model_modal_includes_and_selects_active_model() {
        let mut app = App::new("custom/my-model".into(), true);
        app.open_model_modal();

        assert!(app.model_modal_open);
        assert!(!app.api_key_modal_open);
        assert!(app.model_loading);
        assert_eq!(app.model_list[0], "custom/my-model");
        assert_eq!(app.model_selected, 0);
        assert_eq!(app.chosen_model_on_enter().as_deref(), Some("custom/my-model"));
    }

    #[test]
    fn model_filter_matches_case_insensitively_and_supports_custom_id() {
        let mut app = App::new("anthropic/claude-sonnet-4".into(), false);
        app.open_model_modal();

        app.model_filter = "GEMINI".into();
        let filtered = app.filtered_models();
        assert_eq!(
            filtered,
            vec!["google/gemini-2.5-pro", "google/gemini-2.5-flash"]
        );

        app.model_select_next();
        assert_eq!(
            app.chosen_model_on_enter().as_deref(),
            Some("google/gemini-2.5-flash")
        );
        app.model_select_next();
        assert_eq!(app.model_selected, 1);

        app.model_filter = "my-org/custom-llm".into();
        assert!(app.filtered_models().is_empty());
        assert_eq!(
            app.chosen_model_on_enter().as_deref(),
            Some("my-org/custom-llm")
        );
    }

    #[test]
    fn on_models_loaded_preserves_selection_and_clears_loading() {
        let mut app = App::new("openai/gpt-4o".into(), false);
        app.open_model_modal();
        assert!(app.model_loading);

        app.model_filter = "openai".into();
        app.model_selected = 1;
        let selected_before = app.chosen_model_on_enter().unwrap();
        assert_eq!(selected_before, "openai/gpt-4o");

        app.on_models_loaded(Ok(vec![
            "anthropic/claude-opus-4".into(),
            "openai/gpt-4.1".into(),
            "openai/gpt-4o".into(),
        ]));

        assert!(!app.model_loading);
        assert!(app.model_error.is_none());
        assert_eq!(app.chosen_model_on_enter().as_deref(), Some("openai/gpt-4o"));
    }

    #[test]
    fn on_models_loaded_error_keeps_defaults_and_sets_error() {
        let mut app = App::new("anthropic/claude-sonnet-4".into(), true);
        app.open_model_modal();
        assert!(app.model_loading);

        app.on_models_loaded(Err("HTTP 503 from https://ai-gateway.vercel.sh/v1/models".into()));

        assert!(!app.model_loading);
        assert_eq!(app.model_list.len(), ProviderKind::AiGateway.default_models().len());
        assert_eq!(
            app.model_error.as_deref(),
            Some("Live catalog unavailable (showing defaults): HTTP 503 from https://ai-gateway.vercel.sh/v1/models")
        );
    }

    #[test]
    fn tool_card_lifecycle_and_default_expansion() {
        let mut app = App::new("anthropic/claude-sonnet-4".into(), false);

        // Non-diff tool starts and finishes collapsed by default.
        app.on_agent_event(AgentEvent::ToolCallStarted {
            id: "c1".into(),
            name: "read_file".into(),
            arguments: r#"{"path":"src/lib.rs"}"#.into(),
        });
        assert_eq!(app.messages.len(), 1);
        let read_card = app.messages[0].tool.as_ref().unwrap();
        assert!(read_card.collapsed);
        assert!(read_card.output.is_none());

        app.on_agent_event(AgentEvent::ToolCallFinished {
            id: "c1".into(),
            name: "read_file".into(),
            output: "1 | pub mod ai;\n2 | pub mod core;".into(),
            is_error: false,
        });
        assert_eq!(app.messages.len(), 1);
        let read_card = app.messages[0].tool.as_ref().unwrap();
        assert!(read_card.collapsed);
        assert!(!read_card.is_error);
        assert_eq!(
            read_card.output.as_deref(),
            Some("1 | pub mod ai;\n2 | pub mod core;")
        );

        // edit_file is expanded by default for immediate diff preview.
        app.on_agent_event(AgentEvent::ToolCallStarted {
            id: "c2".into(),
            name: "edit_file".into(),
            arguments: r#"{"path":"src/lib.rs","old_text":"a","new_text":"b"}"#.into(),
        });
        app.on_agent_event(AgentEvent::ToolCallFinished {
            id: "c2".into(),
            name: "edit_file".into(),
            output: "--- a/src/lib.rs\n+++ b/src/lib.rs\n@@ -1,1 +1,1 @@\n-a\n+b".into(),
            is_error: false,
        });
        let edit_card = app.messages[1].tool.as_ref().unwrap();
        assert!(!edit_card.collapsed);
    }

    #[test]
    fn toggle_tool_cards_expands_then_collapses_all() {
        let mut app = App::new("anthropic/claude-sonnet-4".into(), false);
        app.on_agent_event(AgentEvent::ToolCallStarted {
            id: "c1".into(),
            name: "read_file".into(),
            arguments: r#"{"path":"a.rs"}"#.into(),
        });
        app.on_agent_event(AgentEvent::ToolCallStarted {
            id: "c2".into(),
            name: "edit_file".into(),
            arguments: r#"{"path":"b.rs","old_text":"x","new_text":"y"}"#.into(),
        });

        // One collapsed (read_file), one expanded (edit_file) -> first toggle expands all.
        app.toggle_tool_cards();
        assert!(!app.messages[0].tool.as_ref().unwrap().collapsed);
        assert!(!app.messages[1].tool.as_ref().unwrap().collapsed);

        // All expanded -> next toggle collapses all.
        app.toggle_tool_cards();
        assert!(app.messages[0].tool.as_ref().unwrap().collapsed);
        assert!(app.messages[1].tool.as_ref().unwrap().collapsed);

        // All collapsed -> next toggle expands all.
        app.toggle_tool_cards();
        assert!(!app.messages[0].tool.as_ref().unwrap().collapsed);
        assert!(!app.messages[1].tool.as_ref().unwrap().collapsed);
    }

    #[test]
    fn approval_requested_opens_modal_and_clears_on_terminal_events() {
        let mut app = App::new("anthropic/claude-sonnet-4".into(), false);
        assert!(app.pending_approval.is_none());

        app.on_agent_event(AgentEvent::ApprovalRequested {
            id: "c1".into(),
            tool_name: "bash".into(),
            arguments: r#"{"command":"cargo test"}"#.into(),
            risk: RiskLevel::Execute,
        });
        assert_eq!(app.agent_state, AgentState::AwaitingApproval);
        assert_eq!(app.status, "Awaiting approval...");
        assert_eq!(
            app.pending_approval.as_ref().map(|p| (p.id.as_str(), p.risk, p.selected)),
            Some(("c1", RiskLevel::Execute, 0))
        );

        app.on_agent_event(AgentEvent::Cancelled);
        assert!(app.pending_approval.is_none());
        assert_eq!(app.agent_state, AgentState::Cancelled);

        app.on_agent_event(AgentEvent::ApprovalRequested {
            id: "c2".into(),
            tool_name: "edit_file".into(),
            arguments: r#"{"path":"src/lib.rs"}"#.into(),
            risk: RiskLevel::Write,
        });
        assert!(app.pending_approval.is_some());
        app.on_agent_event(AgentEvent::TurnFinished);
        assert!(app.pending_approval.is_none());

        app.on_agent_event(AgentEvent::ApprovalRequested {
            id: "c3".into(),
            tool_name: "bash".into(),
            arguments: r#"{"command":"ls"}"#.into(),
            risk: RiskLevel::Execute,
        });
        app.on_agent_event(AgentEvent::Error("boom".into()));
        assert!(app.pending_approval.is_none());
    }

    #[test]
    fn approval_modal_option_selection_respects_risk_level() {
        let mut app = App::new("anthropic/claude-sonnet-4".into(), false);

        // Execute allows selecting AllowOnce (0), AllowSession (1), Deny (2).
        app.on_agent_event(AgentEvent::ApprovalRequested {
            id: "c1".into(),
            tool_name: "bash".into(),
            arguments: r#"{"command":"cargo test"}"#.into(),
            risk: RiskLevel::Execute,
        });
        assert_eq!(
            app.pending_approval.as_ref().and_then(PendingApproval::decision_for_selected),
            Some(PermissionDecision::AllowOnce)
        );
        app.approval_select_next();
        assert_eq!(
            app.pending_approval.as_ref().and_then(PendingApproval::decision_for_selected),
            Some(PermissionDecision::AllowSession)
        );
        app.approval_select_next();
        assert_eq!(
            app.pending_approval.as_ref().and_then(PendingApproval::decision_for_selected),
            Some(PermissionDecision::Deny)
        );
        app.approval_select_prev();
        assert_eq!(
            app.pending_approval.as_ref().and_then(PendingApproval::decision_for_selected),
            Some(PermissionDecision::AllowSession)
        );

        // Dangerous skips AllowSession when navigating.
        app.on_agent_event(AgentEvent::ApprovalRequested {
            id: "c2".into(),
            tool_name: "bash".into(),
            arguments: r#"{"command":"rm -rf tmp"}"#.into(),
            risk: RiskLevel::Dangerous,
        });
        app.approval_select_next();
        assert_eq!(app.pending_approval.as_ref().unwrap().selected, 2);
        assert_eq!(
            app.pending_approval.as_ref().and_then(PendingApproval::decision_for_selected),
            Some(PermissionDecision::Deny)
        );
        app.approval_select_prev();
        assert_eq!(app.pending_approval.as_ref().unwrap().selected, 0);
        assert_eq!(
            app.pending_approval.as_ref().and_then(PendingApproval::decision_for_selected),
            Some(PermissionDecision::AllowOnce)
        );
    }

    #[test]
    fn history_prev_and_next_preserve_draft_and_dedupe_consecutive() {
        let mut app = App::new("anthropic/claude-sonnet-4".into(), false);

        app.input = "first prompt".into();
        assert_eq!(app.take_input().as_deref(), Some("first prompt"));

        // Consecutive duplicate should not be stored twice.
        app.input = "first prompt".into();
        assert_eq!(app.take_input().as_deref(), Some("first prompt"));

        app.input = "second prompt".into();
        assert_eq!(app.take_input().as_deref(), Some("second prompt"));
        assert_eq!(app.input_history, vec!["first prompt", "second prompt"]);

        // Start typing a draft, then step back and forward through history.
        app.input = "unsent draft".into();
        app.history_prev();
        assert_eq!(app.input, "second prompt");
        assert_eq!(app.history_cursor, Some(1));

        app.history_prev();
        assert_eq!(app.input, "first prompt");
        assert_eq!(app.history_cursor, Some(0));

        // Clamps at oldest entry.
        app.history_prev();
        assert_eq!(app.input, "first prompt");
        assert_eq!(app.history_cursor, Some(0));

        app.history_next();
        assert_eq!(app.input, "second prompt");
        assert_eq!(app.history_cursor, Some(1));

        // Moving past newest restores the saved draft.
        app.history_next();
        assert_eq!(app.input, "unsent draft");
        assert_eq!(app.history_cursor, None);
    }

    #[test]
    fn session_metrics_and_cost_summary_avoid_double_counting() {
        let mut app = App::new("openai/gpt-4o".into(), false);

        app.on_agent_event(AgentEvent::TurnMetrics {
            ttft_ms: Some(120),
            prompt_tokens: Some(100),
            completion_tokens: Some(25),
            cached_tokens: None,
        });
        app.on_agent_event(AgentEvent::CostUpdated {
            cost_usd: Some(0.0025),
            prompt_tokens: Some(100),
            completion_tokens: Some(25),
        });
        app.on_agent_event(AgentEvent::TurnFinished);

        assert_eq!(app.turns_completed, 1);
        assert_eq!(app.total_prompt_tokens, 100);
        assert_eq!(app.total_completion_tokens, 25);

        let summary = app.format_cost_summary();
        assert!(summary.contains("openai/gpt-4o"));
        assert!(summary.contains("Turns completed: 1"));
        assert!(summary.contains("100 prompt / 25 completion / 125 total"));
        assert!(summary.contains("120ms"));
        assert!(summary.contains("$0.002500"));
    }

    #[test]
    fn context_usage_compacted_and_bar_formatting() {
        let mut app = App::new("anthropic/claude-sonnet-4".into(), false);
        assert_eq!(app.context_window, 200_000);
        assert_eq!(app.format_context_bar(), ("ctx:[░░░░░] 0%".into(), Color::Green));

        app.on_agent_event(AgentEvent::ContextUsage {
            estimated_tokens: 84_000,
            context_window: 200_000,
        });
        assert_eq!(app.context_tokens, 84_000);
        assert_eq!(
            app.format_context_bar(),
            ("ctx:[██░░░] 42%".into(), Color::Green)
        );

        app.on_agent_event(AgentEvent::ContextUsage {
            estimated_tokens: 140_000,
            context_window: 200_000,
        });
        assert_eq!(
            app.format_context_bar(),
            ("ctx:[████░] 70%".into(), Color::Yellow)
        );

        app.on_agent_event(AgentEvent::ContextUsage {
            estimated_tokens: 170_000,
            context_window: 200_000,
        });
        assert_eq!(
            app.format_context_bar(),
            ("ctx:[████░] 85%".into(), Color::Red)
        );

        app.on_agent_event(AgentEvent::Compacted {
            before_messages: 10,
            after_messages: 4,
            before_tokens: 170_000,
            after_tokens: 20_000,
        });
        assert_eq!(
            app.messages.last().unwrap().content,
            "Compacted history: 10 -> 4 msgs (~170000 -> ~20000 tokens)."
        );
    }

    #[test]
    fn sessions_modal_and_session_loaded_rebuild_transcript() {
        use crate::ai::{Message, ToolCall};

        let mut app = App::new("openai/gpt-4o".into(), false);
        app.scroll = 12;
        app.auto_scroll = false;

        let sessions = vec![
            SessionSummary {
                id: "sess_2".into(),
                title: "Second session".into(),
                model: "openai/gpt-4o".into(),
                updated_ms: 2000,
                message_count: 4,
            },
            SessionSummary {
                id: "sess_1".into(),
                title: "First session".into(),
                model: "anthropic/claude-sonnet-4".into(),
                updated_ms: 1000,
                message_count: 2,
            },
        ];

        app.open_sessions_modal(sessions);
        assert!(app.sessions_modal_open);
        assert!(!app.model_modal_open);
        assert!(!app.api_key_modal_open);
        assert_eq!(app.chosen_session_on_enter().as_deref(), Some("sess_2"));

        app.session_select_next();
        assert_eq!(app.chosen_session_on_enter().as_deref(), Some("sess_1"));
        app.session_select_next();
        assert_eq!(app.chosen_session_on_enter().as_deref(), Some("sess_1"));
        app.session_select_prev();
        assert_eq!(app.chosen_session_on_enter().as_deref(), Some("sess_2"));

        app.close_sessions_modal();
        assert!(!app.sessions_modal_open);
        assert_eq!(app.chosen_session_on_enter(), None);

        app.on_agent_event(AgentEvent::SessionLoaded {
            session_id: "sess_1".into(),
            messages: vec![
                Message::system("You are ruy."),
                Message::user("hello"),
                Message::assistant_with_tool_calls(
                    Some("checking".into()),
                    vec![ToolCall {
                        id: "c1".into(),
                        name: "read_file".into(),
                        arguments: r#"{"path":"lib.rs"}"#.into(),
                    }],
                ),
                Message::tool_result("c1".into(), "read_file".into(), "pub mod ai;".into()),
                Message::assistant("done"),
            ],
            node_count: 6,
        });

        assert_eq!(app.scroll, 0);
        assert!(app.auto_scroll);
        // System prompt skipped -> user, assistant, tool card, assistant, sys note.
        assert_eq!(app.messages.len(), 5);
        assert_eq!(app.messages[0].role, Role::User);
        assert_eq!(app.messages[0].content, "hello");
        assert_eq!(app.messages[1].role, Role::Assistant);
        assert_eq!(app.messages[1].content, "checking");
        let card = app.messages[2].tool.as_ref().unwrap();
        assert_eq!(card.name, "read_file");
        assert_eq!(card.output.as_deref(), Some("pub mod ai;"));
        assert_eq!(app.messages[3].role, Role::Assistant);
        assert_eq!(app.messages[3].content, "done");
        assert_eq!(app.messages[4].role, Role::System);
        assert_eq!(app.messages[4].content, "Loaded session sess_1 (6 nodes).");
    }

    #[test]
    fn welcome_state_starts_with_empty_messages() {
        let app = App::new("anthropic/claude-sonnet-4".into(), false);
        assert!(app.messages.is_empty());
        assert!(app.auto_scroll);
    }

    #[test]
    fn slash_suggestions_filter_navigate_autocomplete_and_dismiss() {
        let mut app = App::new("anthropic/claude-sonnet-4".into(), false);

        // Hidden when input doesn't start with '/'.
        assert!(app.slash_suggestions().is_empty());
        app.input = "hello".into();
        assert!(app.slash_suggestions().is_empty());

        // Shows all commands for bare '/'.
        app.input = "/".into();
        app.on_input_changed();
        assert_eq!(app.slash_suggestions().len(), commands::SLASH_COMMANDS.len());
        assert_eq!(app.slash_selected_command(), Some("/model"));

        // Navigation clamps at bounds.
        app.slash_select_prev();
        assert_eq!(app.slash_selected, 0);
        app.slash_select_next();
        assert_eq!(app.slash_selected, 1);
        assert_eq!(app.slash_selected_command(), Some("/key"));

        // Prefix filter narrows and clamps selection.
        app.input = "/re".into();
        app.on_input_changed();
        let filtered: Vec<&str> = app.slash_suggestions().iter().map(|s| s.name).collect();
        assert_eq!(filtered, vec!["/reasoning", "/rewind", "/replay"]);
        assert_eq!(app.slash_selected, 1);
        assert_eq!(app.slash_selected_command(), Some("/rewind"));

        // Fallback to substring match (case-insensitive) when no prefix matches.
        app.input = "COMP".into();
        assert!(app.slash_suggestions().is_empty()); // doesn't start with '/'
        app.input = "/OMP".into();
        app.on_input_changed();
        let sub: Vec<&str> = app.slash_suggestions().iter().map(|s| s.name).collect();
        assert_eq!(sub, vec!["/compact"]);

        // Autocomplete replaces input; '/rewind' gets trailing space so suggestions hide.
        app.input = "/rew".into();
        app.on_input_changed();
        assert!(app.slash_autocomplete());
        assert_eq!(app.input, "/rewind ");
        assert!(app.slash_suggestions().is_empty());

        // Other commands autocomplete without trailing space.
        app.input = "/mo".into();
        app.on_input_changed();
        assert!(app.slash_autocomplete());
        assert_eq!(app.input, "/model");

        // Esc dismissal hides suggestions until input changes again.
        app.slash_dismissed = true;
        assert!(app.slash_suggestions().is_empty());
        app.input.push(' ');
        app.on_input_changed();
        // Contains space, so still hidden.
        assert!(app.slash_suggestions().is_empty());
        app.input.pop();
        app.on_input_changed();
        assert!(!app.slash_dismissed);
        assert_eq!(app.slash_selected_command(), Some("/model"));

        // Hidden while streaming or when a modal is open.
        app.is_streaming = true;
        assert!(app.slash_suggestions().is_empty());
        app.is_streaming = false;
        app.open_model_modal();
        assert!(app.slash_suggestions().is_empty());
    }

    #[test]
    fn scroll_by_clamps_and_toggles_auto_scroll() {
        let mut app = App::new("anthropic/claude-sonnet-4".into(), false);

        // When nothing overflows, scrolling stays pinned at bottom with auto_scroll enabled.
        app.last_max_scroll.set(0);
        app.scroll_by(-3);
        assert_eq!(app.scroll, 0);
        assert!(app.auto_scroll);

        // Simulate scrollable transcript.
        app.last_max_scroll.set(10);
        app.auto_scroll = true;

        // Scrolling up disables auto_scroll and moves up from max.
        app.scroll_by(-3);
        assert!(!app.auto_scroll);
        assert_eq!(app.scroll, 7);

        // Scrolling past top clamps at 0.
        app.scroll_by(-50);
        assert!(!app.auto_scroll);
        assert_eq!(app.scroll, 0);

        // Scrolling down moves toward bottom.
        app.scroll_by(4);
        assert!(!app.auto_scroll);
        assert_eq!(app.scroll, 4);

        // Scrolling to or past max clamps at max and re-enables auto_scroll.
        app.scroll_by(10);
        assert!(app.auto_scroll);
        assert_eq!(app.scroll, 10);

        // scroll_to_top / scroll_to_bottom work cleanly.
        app.scroll_to_top();
        assert!(!app.auto_scroll);
        assert_eq!(app.scroll, 0);
        app.scroll_to_bottom();
        assert!(app.auto_scroll);
        assert_eq!(app.scroll, 10);
    }

    #[test]
    fn spinner_advances_and_wraps() {
        let mut app = App::new("anthropic/claude-sonnet-4".into(), false);
        let first = app.spinner_frame();
        for _ in 0..SPINNER_FRAMES.len() {
            app.advance_spinner();
        }
        assert_eq!(app.spinner_frame(), first);
        assert_eq!(app.spinner_tick, SPINNER_FRAMES.len());
    }

    #[test]
    fn compact_token_formatting_and_input_wrapping() {
        assert_eq!(format_tokens_compact(340), "340");
        assert_eq!(format_tokens_compact(1200), "1.2k");
        assert_eq!(format_tokens_compact(1_500_000), "1.5m");

        let (rows, crow, ccol) = wrap_input_lines("hello\nworld", 10);
        assert_eq!(rows, vec!["hello", "world"]);
        assert_eq!((crow, ccol), (1, 5));

        let (wrapped, wrow, wcol) = wrap_input_lines("abcdefgh", 5);
        assert_eq!(wrapped, vec!["abcde", "fgh"]);
        assert_eq!((wrow, wcol), (1, 3));
    }

    #[test]
    fn turn_started_does_not_push_empty_assistant_message() {
        let mut app = App::new("anthropic/claude-sonnet-4".into(), false);
        app.on_agent_event(AgentEvent::TurnStarted);

        assert!(app.is_streaming);
        assert_eq!(app.agent_state, AgentState::Streaming);
        assert!(app.turn_started_at.is_some());
        assert!(app.messages.is_empty());

        // Empty text delta should still not push a placeholder message.
        app.on_agent_event(AgentEvent::TextDelta(String::new()));
        assert!(app.messages.is_empty());

        // First non-empty text delta creates the assistant message.
        app.on_agent_event(AgentEvent::TextDelta("Hello".into()));
        assert_eq!(app.messages.len(), 1);
        assert_eq!(app.messages[0].role, Role::Assistant);
        assert_eq!(app.messages[0].content, "Hello");

        app.on_agent_event(AgentEvent::TurnFinished);
        assert!(!app.is_streaming);
        assert!(app.turn_started_at.is_none());
    }

    #[test]
    fn reasoning_delta_creates_thinking_block_and_auto_collapses_on_text_delta() {
        let mut app = App::new("deepseek/deepseek-r1".into(), false);
        app.on_agent_event(AgentEvent::TurnStarted);
        app.on_agent_event(AgentEvent::ReasoningDelta("Analyzing ".into()));
        app.on_agent_event(AgentEvent::ReasoningDelta("the file.".into()));

        assert_eq!(app.messages.len(), 1);
        assert_eq!(app.messages[0].role, Role::Thinking);
        let thinking = app.messages[0].thinking.as_ref().unwrap();
        assert_eq!(thinking.content, "Analyzing the file.");
        assert!(thinking.elapsed_ms.is_none());
        assert!(!thinking.collapsed);

        // TextDelta finalizes and auto-collapses the active thinking block.
        app.on_agent_event(AgentEvent::TextDelta("Here is the answer.".into()));
        assert_eq!(app.messages.len(), 2);
        let thinking = app.messages[0].thinking.as_ref().unwrap();
        assert!(thinking.elapsed_ms.is_some());
        assert!(thinking.collapsed);
        assert_eq!(app.messages[1].role, Role::Assistant);
        assert_eq!(app.messages[1].content, "Here is the answer.");

        // Ctrl+O toggles thinking blocks alongside tool cards.
        app.toggle_tool_cards();
        assert!(!app.messages[0].thinking.as_ref().unwrap().collapsed);
        app.toggle_tool_cards();
        assert!(app.messages[0].thinking.as_ref().unwrap().collapsed);
    }

    #[test]
    fn diff_stats_and_tool_target_formatting() {
        let diff = "\
--- a/crates/ruy/src/main.rs
+++ b/crates/ruy/src/main.rs
@@ -1,4 +1,5 @@
 fn main() {
-    println!(\"old\");
+    println!(\"new 1\");
+    println!(\"new 2\");
 }";
        assert_eq!(diff_stats(diff), (2, 1));
        assert_eq!(parse_exit_code("exit_code: 7\nstderr: boom"), Some(7));
        assert_eq!(parse_exit_code("exit_code: 0\nok"), Some(0));

        assert_eq!(
            format_tool_target(
                "read_file",
                r#"{"path":"crates/ruy/src/main.rs","start_line":10,"end_line":40}"#
            ),
            "crates/ruy/src/main.rs:10-40"
        );
        assert_eq!(
            format_tool_target("read_file", r#"{"path":"src/lib.rs"}"#),
            "src/lib.rs"
        );
        assert_eq!(
            format_tool_target("edit_file", r#"{"path":"src/lib.rs"}"#),
            "src/lib.rs"
        );
        assert_eq!(
            format_tool_target("bash", r#"{"command":"cargo test --workspace"}"#),
            "$ cargo test --workspace"
        );
        assert_eq!(
            format_tool_target("search", r#"{"pattern":"StreamEvent","path":"crates/ruy"}"#),
            r#"/"StreamEvent" in crates/ruy"#
        );
        assert_eq!(
            format_tool_target("search", r#"{"pattern":"TODO"}"#),
            r#"/"TODO""#
        );
        assert_eq!(format_tool_target("list_dir", r#"{}"#), ".");
    }

    #[test]
    fn last_assistant_text_and_full_transcript_text() {
        let mut app = App::new("anthropic/claude-sonnet-4".into(), false);
        assert_eq!(app.last_assistant_text(), None);
        assert_eq!(app.full_transcript_text(), "");

        app.messages.push(ChatMessage::new(Role::User, "Hello"));
        assert_eq!(app.last_assistant_text(), None);

        app.messages
            .push(ChatMessage::new(Role::Assistant, "First answer"));
        app.messages.push(ChatMessage::thinking_block());
        app.messages
            .last_mut()
            .unwrap()
            .thinking
            .as_mut()
            .unwrap()
            .content = "Checking files".into();
        app.messages.push(ChatMessage::tool_card(ToolCard {
            id: "call_1".into(),
            name: "read_file".into(),
            arguments: r#"{"path":"README.md"}"#.into(),
            live_output: String::new(),
            output: Some("# ruy".into()),
            is_error: false,
            collapsed: true,
        }));
        app.messages
            .push(ChatMessage::new(Role::Assistant, "Second answer"));
        app.messages.push(ChatMessage::new(Role::Assistant, "   "));
        app.push_system_message("Copied.");

        assert_eq!(app.last_assistant_text(), Some("Second answer"));

        let transcript = app.full_transcript_text();
        assert!(transcript.contains("You:\nHello"));
        assert!(transcript.contains("ruy:\nFirst answer"));
        assert!(transcript.contains("[Thinking]\nChecking files"));
        assert!(transcript.contains("[Tool: read_file]\nargs: {\"path\":\"README.md\"}\noutput: # ruy"));
        assert!(transcript.contains("ruy:\nSecond answer"));
        assert!(transcript.contains("[System]\nCopied."));
    }

    #[test]
    fn text_selection_normalized_handles_forward_and_backward_drags() {
        let forward = TextSelection {
            start: (2, 1),
            end: (8, 3),
        };
        assert_eq!(forward.normalized(), ((2, 1), (8, 3)));

        let backward_rows = TextSelection {
            start: (8, 3),
            end: (2, 1),
        };
        assert_eq!(backward_rows.normalized(), ((2, 1), (8, 3)));

        let backward_same_row = TextSelection {
            start: (9, 2),
            end: (3, 2),
        };
        assert_eq!(backward_same_row.normalized(), ((3, 2), (9, 2)));

        let same_point = TextSelection {
            start: (4, 4),
            end: (4, 4),
        };
        assert_eq!(same_point.normalized(), ((4, 4), (4, 4)));
    }

    #[test]
    fn extract_selected_text_single_and_multi_line() {
        let app = App::new("anthropic/claude-sonnet-4".into(), false);
        let grid: Vec<Vec<String>> = [
            "            ",
            "Hello world ",
            "Second line ",
            "Third end   ",
            "            ",
        ]
        .iter()
        .map(|row| row.chars().map(|c| c.to_string()).collect())
        .collect();
        *app.last_screen_grid.borrow_mut() = grid;

        // Single-line selection (forward).
        assert_eq!(
            app.extract_selected_text(TextSelection {
                start: (0, 1),
                end: (4, 1),
            }),
            "Hello"
        );

        // Single-line selection (backward).
        assert_eq!(
            app.extract_selected_text(TextSelection {
                start: (10, 1),
                end: (6, 1),
            }),
            "world"
        );

        // Multi-line selection trims trailing spaces and outer empty lines.
        assert_eq!(
            app.extract_selected_text(TextSelection {
                start: (6, 1),
                end: (4, 3),
            }),
            "world\nSecond line\nThird"
        );

        // Outer blank rows are trimmed while keeping content.
        assert_eq!(
            app.extract_selected_text(TextSelection {
                start: (0, 0),
                end: (11, 4),
            }),
            "Hello world\nSecond line\nThird end"
        );

        // Whitespace-only selection returns empty string.
        assert_eq!(
            app.extract_selected_text(TextSelection {
                start: (0, 0),
                end: (5, 0),
            }),
            ""
        );
    }

    #[test]
    fn copy_toast_expires_after_duration() {
        let mut app = App::new("anthropic/claude-sonnet-4".into(), false);
        assert_eq!(app.active_copy_toast(), None);

        app.set_copy_toast("✓ Copied 12 chars");
        assert_eq!(app.active_copy_toast(), Some("✓ Copied 12 chars"));
        assert!(!app.clear_expired_copy_toast());

        app.copy_toast = Some((
            "✓ Copied 12 chars".into(),
            Instant::now() - Duration::from_secs(3),
        ));
        assert_eq!(app.active_copy_toast(), None);
        assert!(app.clear_expired_copy_toast());
        assert!(app.copy_toast.is_none());
    }

    #[test]
    fn toggle_thinking_blocks_only_toggles_thinking_messages() {
        let mut app = App::new("deepseek/deepseek-r1".into(), false);
        app.messages.push(ChatMessage {
            role: Role::Thinking,
            content: String::new(),
            tool: None,
            thinking: Some(ThinkingBlock {
                content: "Step 1".into(),
                elapsed_ms: Some(1200),
                started_at: None,
                collapsed: true,
            }),
        });
        app.messages.push(ChatMessage {
            role: Role::Thinking,
            content: String::new(),
            tool: None,
            thinking: Some(ThinkingBlock {
                content: "Step 2".into(),
                elapsed_ms: Some(800),
                started_at: None,
                collapsed: false,
            }),
        });
        app.messages.push(ChatMessage::tool_card(ToolCard {
            id: "t1".into(),
            name: "read_file".into(),
            arguments: "{}".into(),
            live_output: String::new(),
            output: Some("ok".into()),
            is_error: false,
            collapsed: true,
        }));

        // One collapsed thinking block -> expands all thinking blocks; tool card stays untouched.
        app.toggle_thinking_blocks();
        assert!(!app.messages[0].thinking.as_ref().unwrap().collapsed);
        assert!(!app.messages[1].thinking.as_ref().unwrap().collapsed);
        assert!(app.messages[2].tool.as_ref().unwrap().collapsed);

        // All expanded -> collapses all thinking blocks; tool card stays untouched.
        app.toggle_thinking_blocks();
        assert!(app.messages[0].thinking.as_ref().unwrap().collapsed);
        assert!(app.messages[1].thinking.as_ref().unwrap().collapsed);
        assert!(app.messages[2].tool.as_ref().unwrap().collapsed);
    }

    #[test]
    fn toggle_message_at_row_toggles_thinking_and_tool_headers_from_draw() {
        use ratatui::backend::TestBackend;
        use ratatui::Terminal;

        let mut app = App::new("deepseek/deepseek-r1".into(), false);
        app.messages.push(ChatMessage {
            role: Role::Thinking,
            content: String::new(),
            tool: None,
            thinking: Some(ThinkingBlock {
                content: "Analyzing table layout".into(),
                elapsed_ms: Some(1800),
                started_at: None,
                collapsed: true,
            }),
        });
        app.messages.push(ChatMessage::tool_card(ToolCard {
            id: "t1".into(),
            name: "read_file".into(),
            arguments: r#"{"path":"README.md"}"#.into(),
            live_output: String::new(),
            output: Some("line 1\nline 2".into()),
            is_error: false,
            collapsed: true,
        }));

        let backend = TestBackend::new(80, 20);
        let mut terminal = Terminal::new(backend).unwrap();
        terminal.draw(|frame| app.draw(frame)).unwrap();

        let rows = app.clickable_rows.borrow().clone();
        assert_eq!(rows.len(), 2);
        let (thinking_row, thinking_idx) = rows[0];
        let (tool_row, tool_idx) = rows[1];
        assert_eq!(thinking_idx, 0);
        assert_eq!(tool_idx, 1);

        // Collapsed thinking header shows the click / ^T hint.
        let buf = terminal.backend().buffer();
        let thinking_line: String = (0..80)
            .map(|x| buf.cell((x, thinking_row)).unwrap().symbol())
            .collect();
        assert!(thinking_line.contains("▸ Thought for 1.8s  · click or ^T"));

        // Non-header row does nothing.
        assert!(!app.toggle_message_at_row(thinking_row + 5));

        // Clicking thinking header expands it (and only it).
        assert!(app.toggle_message_at_row(thinking_row));
        assert!(!app.messages[0].thinking.as_ref().unwrap().collapsed);
        assert!(app.messages[1].tool.as_ref().unwrap().collapsed);

        // Clicking tool header expands it.
        assert!(app.toggle_message_at_row(tool_row));
        assert!(!app.messages[1].tool.as_ref().unwrap().collapsed);

        // Clicking again collapses it.
        assert!(app.toggle_message_at_row(tool_row));
        assert!(app.messages[1].tool.as_ref().unwrap().collapsed);

        // Modal open blocks click-to-toggle.
        app.open_provider_modal();
        assert!(!app.toggle_message_at_row(thinking_row));
        assert!(!app.messages[0].thinking.as_ref().unwrap().collapsed);
    }

    #[test]
    fn clickable_row_matches_rendered_row_after_word_wrapped_prose() {
        use ratatui::backend::TestBackend;
        use ratatui::Terminal;

        let mut app = App::new("deepseek/deepseek-r1".into(), false);
        // Deliberately craft long words so word-wrapping wraps earlier than ceil(len / width),
        // exposing any mismatch between line_visual_height and Paragraph::wrap.
        app.messages.push(ChatMessage::new(
            Role::User,
            "supercalifragilisticexpialidocious internationalization representation \
             counterrevolutionaries electroencephalographically incomprehensible \
             unquestionably extraordinary transformation",
        ));
        app.messages.push(ChatMessage {
            role: Role::Thinking,
            content: String::new(),
            tool: None,
            thinking: Some(ThinkingBlock {
                content: "Step A: inspect wrapping\nStep B: verify exact click hit".into(),
                elapsed_ms: Some(2400),
                started_at: None,
                collapsed: true,
            }),
        });

        // Narrow enough to force multiple word wraps in the user message above the thought block.
        let width: u16 = 44;
        let height: u16 = 24;
        let backend = TestBackend::new(width, height);
        let mut terminal = Terminal::new(backend).unwrap();
        terminal.draw(|frame| app.draw(frame)).unwrap();

        let buf = terminal.backend().buffer();
        let actual_row = (0..height)
            .find(|&y| {
                let line: String = (0..width)
                    .map(|x| buf.cell((x, y)).unwrap().symbol())
                    .collect();
                line.contains("▸ Thought")
            })
            .expect("expected collapsed '▸ Thought' row in buffer");

        let rows = app.clickable_rows.borrow().clone();
        assert_eq!(rows, vec![(actual_row, 1)]);

        assert!(app.toggle_message_at_row(actual_row));
        assert!(!app.messages[1].thinking.as_ref().unwrap().collapsed);
        assert!(app.auto_scroll);
    }

    #[test]
    fn progress_bar_renders_cleanly_across_ticks_and_narrow_widths() {
        use ratatui::backend::TestBackend;
        use ratatui::Terminal;

        let mut app = App::new("anthropic/claude-sonnet-4".into(), false);

        // Idle: no progress bar row is drawn.
        let mut term = Terminal::new(TestBackend::new(80, 16)).unwrap();
        term.draw(|frame| app.draw(frame)).unwrap();
        let idle_buf = term.backend().buffer();
        for y in 0..16 {
            let line: String = (0..80)
                .map(|x| idle_buf.cell((x, y)).unwrap().symbol())
                .collect();
            assert!(!line.contains("Esc / ^C cancel"));
        }

        // Streaming: animated bar moves across ticks and shows phase + elapsed + cancel hint.
        app.on_agent_event(AgentEvent::TurnStarted);
        app.turn_started_at = Some(Instant::now() - Duration::from_millis(2400));

        let mut bar_positions = Vec::new();
        for tick in [0usize, 7, 14, 21, 28] {
            app.spinner_tick = tick;
            let mut t = Terminal::new(TestBackend::new(80, 16)).unwrap();
            t.draw(|frame| app.draw(frame)).unwrap();
            let buf = t.backend().buffer();
            let line: String = (0..80)
                .map(|x| buf.cell((x, 11)).unwrap().symbol())
                .collect();
            assert!(line.contains("━"), "missing active bar segment at tick {tick}: {line:?}");
            assert!(line.contains("Thinking…"), "missing phase label at tick {tick}: {line:?}");
            assert!(line.contains("Esc / ^C cancel"), "missing cancel hint at tick {tick}: {line:?}");
            bar_positions.push(line.find('━').unwrap());
        }
        assert_eq!(bar_positions[0], bar_positions[4]);
        assert!(bar_positions[2] > bar_positions[0]);
        assert_eq!(bar_positions[1], bar_positions[3]);

        // ExecutingTools shows active tool name; AwaitingApproval hides elapsed.
        app.on_agent_event(AgentEvent::ToolCallStarted {
            id: "c1".into(),
            name: "read_file".into(),
            arguments: "{}".into(),
        });
        app.on_agent_event(AgentEvent::StateChanged(AgentState::ExecutingTools));
        let mut t = Terminal::new(TestBackend::new(80, 16)).unwrap();
        t.draw(|frame| app.draw(frame)).unwrap();
        let tool_line: String = (0..80)
            .map(|x| t.backend().buffer().cell((x, 11)).unwrap().symbol())
            .collect();
        assert!(tool_line.contains("Running read_file…"));

        app.on_agent_event(AgentEvent::ApprovalRequested {
            id: "c1".into(),
            tool_name: "read_file".into(),
            arguments: "{}".into(),
            risk: RiskLevel::ReadOnly,
        });
        let mut t = Terminal::new(TestBackend::new(80, 16)).unwrap();
        t.draw(|frame| app.draw(frame)).unwrap();
        let bar_area = Rect::new(0, 0, 80, 1);
        let mut direct_term = Terminal::new(TestBackend::new(80, 1)).unwrap();
        direct_term
            .draw(|frame| app.draw_progress_bar(frame, bar_area))
            .unwrap();
        let approval_line: String = (0..80)
            .map(|x| direct_term.backend().buffer().cell((x, 0)).unwrap().symbol())
            .collect();
        assert!(approval_line.contains("Awaiting approval…"));

        // Narrow terminals never panic for any tick value.
        for width in [0u16, 1, 5, 18, 20, 28, 40] {
            for tick in [0usize, 5, 14, 27] {
                app.spinner_tick = tick;
                let mut narrow = Terminal::new(TestBackend::new(width.max(1), 1)).unwrap();
                narrow
                    .draw(|frame| app.draw_progress_bar(frame, Rect::new(0, 0, width, 1)))
                    .unwrap();
            }
        }
    }

    #[test]
    fn input_cursor_movement_mid_string_editing_and_utf8_safety() {
        let mut app = App::new("anthropic/claude-sonnet-4".into(), false);

        // Insert & move left/right & mid-string insert.
        app.set_input("helo wrld".into());
        assert_eq!(app.input_cursor, 9);
        app.input_move_left();
        app.input_move_left();
        app.input_move_left();
        app.input_insert_char('o');
        assert_eq!(app.input, "helo world");
        assert_eq!(app.input_cursor, 7);

        // Backspace & delete mid-string.
        app.input_move_home();
        assert_eq!(app.input_cursor, 0);
        app.input_backspace(); // no-op at start
        assert_eq!(app.input, "helo world");
        app.input_move_right();
        app.input_move_right();
        app.input_insert_char('l');
        assert_eq!(app.input, "hello world");
        assert_eq!(app.input_cursor, 3);
        app.input_insert_char('X');
        app.input_backspace();
        assert_eq!(app.input, "hello world");
        app.input_move_end();
        assert_eq!(app.input_cursor, 11);
        app.input_delete(); // no-op at end
        app.input_move_home();
        app.input_delete();
        assert_eq!(app.input, "ello world");
        app.input_insert_char('h');
        assert_eq!(app.input, "hello world");

        // Word movement & Ctrl+W / Ctrl+K.
        app.set_input("cargo test --workspace".into());
        app.input_move_word_left();
        assert_eq!(app.input_cursor, 13);
        app.input_move_word_left();
        assert_eq!(app.input_cursor, 6);
        app.input_move_word_right();
        assert_eq!(app.input_cursor, 10);
        app.input_delete_word_back();
        assert_eq!(app.input, "cargo  --workspace");
        assert_eq!(app.input_cursor, 6);
        app.input_delete_to_end();
        assert_eq!(app.input, "cargo ");
        assert_eq!(app.input_cursor, 6);

        // Clear & UTF-8 multi-byte characters (accented + emoji).
        app.clear_input();
        assert_eq!(app.input, "");
        assert_eq!(app.input_cursor, 0);
        app.set_input("café 🚀!".into());
        assert_eq!(app.input_cursor, 7);
        app.input_move_left();
        app.input_move_left(); // before 🚀
        app.input_insert_char('✨');
        assert_eq!(app.input, "café ✨🚀!");
        app.input_move_home();
        app.input_move_right();
        app.input_move_right();
        app.input_move_right();
        app.input_delete(); // delete 'é'
        assert_eq!(app.input, "caf ✨🚀!");

        // Visual cursor mapping across newlines and soft-wrap.
        let (rows, crow, ccol) = wrap_input_lines_with_cursor("hello\nworld", 10, 5);
        assert_eq!(rows, vec!["hello", "world"]);
        assert_eq!((crow, ccol), (0, 5));
        let (_, crow2, ccol2) = wrap_input_lines_with_cursor("hello\nworld", 10, 6);
        assert_eq!((crow2, ccol2), (1, 0));
        let (wrows, wrow, wcol) = wrap_input_lines_with_cursor("abcdefgh", 5, 5);
        assert_eq!(wrows, vec!["abcde", "fgh"]);
        assert_eq!((wrow, wcol), (1, 0));
        // Composer scrolling keeps cursor row visible.
        assert_eq!(input_scroll_y(6, 4, 0), 0);
        assert_eq!(input_scroll_y(6, 4, 1), 1);
        assert_eq!(input_scroll_y(6, 4, 5), 2);
    }

    #[test]
    fn tool_output_delta_streams_live_and_clears_on_finish() {
        let mut app = App::new("anthropic/claude-sonnet-4".into(), false);
        app.on_agent_event(AgentEvent::ToolCallStarted {
            id: "bash_1".into(),
            name: "bash".into(),
            arguments: r#"{"command":"echo hi"}"#.into(),
        });

        for i in 1..=8 {
            app.on_agent_event(AgentEvent::ToolOutputDelta {
                id: "bash_1".into(),
                chunk: format!("line {i}\n\n"),
            });
        }
        // Unrelated id does not touch bash_1.
        app.on_agent_event(AgentEvent::ToolOutputDelta {
            id: "other".into(),
            chunk: "ignored\n".into(),
        });

        let card = app.messages[0].tool.as_ref().unwrap();
        assert!(card.output.is_none());
        assert!(card.collapsed);
        assert!(card.live_output.contains("line 8"));
        assert!(!card.live_output.contains("ignored"));

        // Running collapsed card still renders last 6 non-empty lines along the dim rail.
        let mut lines = Vec::new();
        render_tool_card(card, "⠋", &mut lines);
        let rendered: Vec<String> = lines
            .iter()
            .map(|l| {
                l.spans
                    .iter()
                    .map(|s| s.content.as_ref())
                    .collect::<String>()
            })
            .collect();
        assert!(rendered[0].contains("running…"));
        assert_eq!(rendered.len(), 7); // header + 6 live output lines
        assert_eq!(rendered[1], "  │ line 3");
        assert_eq!(rendered[6], "  │ line 8");

        // Cap trims from the front on UTF-8 boundary when output exceeds 16KB.
        app.on_agent_event(AgentEvent::ToolOutputDelta {
            id: "bash_1".into(),
            chunk: "é".repeat(MAX_LIVE_TOOL_OUTPUT_BYTES),
        });
        assert!(
            app.messages[0].tool.as_ref().unwrap().live_output.len() <= MAX_LIVE_TOOL_OUTPUT_BYTES
        );

        // Finishing clears live_output.
        app.on_agent_event(AgentEvent::ToolCallFinished {
            id: "bash_1".into(),
            name: "bash".into(),
            output: "exit_code: 0\n--- stdout ---\ndone".into(),
            is_error: false,
        });
        let finished = app.messages[0].tool.as_ref().unwrap();
        assert!(finished.live_output.is_empty());
        assert!(finished.output.is_some());
    }
}
