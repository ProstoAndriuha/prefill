use std::cell::Cell;

use ratatui::layout::{Constraint, Direction, Layout, Position, Rect};
use ratatui::style::{Color, Modifier, Style};
use ratatui::text::{Line, Span};
use ratatui::widgets::{Block, Borders, Clear, Paragraph, Wrap};
use ratatui::Frame;

use crate::ai::gateway::DEFAULT_MODELS;
use crate::ai::ChatRole;
use crate::core::{
    context_window_for_model, AgentEvent, AgentState, PermissionDecision, RiskLevel,
};
use crate::session::SessionSummary;
use crate::tui::markdown;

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
    System,
    Tool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ToolCard {
    pub id: String,
    pub name: String,
    pub arguments: String,
    pub output: Option<String>,
    pub is_error: bool,
    pub collapsed: bool,
}

#[derive(Debug, Clone)]
pub struct ChatMessage {
    pub role: Role,
    pub content: String,
    pub tool: Option<ToolCard>,
}

impl ChatMessage {
    pub fn new(role: Role, content: impl Into<String>) -> Self {
        Self {
            role,
            content: content.into(),
            tool: None,
        }
    }

    pub fn tool_card(card: ToolCard) -> Self {
        Self {
            role: Role::Tool,
            content: String::new(),
            tool: Some(card),
        }
    }
}

/// Holds all UI-only state for the TUI (completely decoupled from `ruy::core`).
pub struct App {
    pub messages: Vec<ChatMessage>,
    pub input: String,
    pub is_streaming: bool,
    pub agent_state: AgentState,
    pub status: String,
    pub model: String,
    pub is_mock: bool,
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
    last_max_scroll: Cell<u16>,
    last_step_had_prompt_tokens: bool,
    last_step_had_completion_tokens: bool,
    pub should_quit: bool,
    pub api_key_modal_open: bool,
    pub api_key_input: String,
    pub api_key_error: Option<String>,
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
    pub fn new(model: String, is_mock: bool) -> Self {
        let welcome = if is_mock {
            "Welcome to ruy (mock mode). Enter an API key or run /help, /key, or /model anytime."
        } else {
            "Welcome to ruy. Type a prompt and press Enter (/help for commands & shortcuts, @file to attach files)."
        };

        let context_window = context_window_for_model(&model);
        Self {
            messages: vec![ChatMessage::new(Role::System, welcome)],
            input: String::new(),
            is_streaming: false,
            agent_state: AgentState::Idle,
            status: "Idle".into(),
            model,
            is_mock,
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
            last_max_scroll: Cell::new(0),
            last_step_had_prompt_tokens: false,
            last_step_had_completion_tokens: false,
            should_quit: false,
            api_key_modal_open: is_mock,
            api_key_input: String::new(),
            api_key_error: None,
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
        self.model_modal_open = false;
        self.sessions_modal_open = false;
        self.api_key_modal_open = true;
        self.api_key_input.clear();
        self.api_key_error = None;
    }

    pub fn close_api_key_modal(&mut self) {
        self.api_key_modal_open = false;
        self.api_key_input.clear();
        self.api_key_error = None;
    }

    pub fn open_model_modal(&mut self) {
        self.api_key_modal_open = false;
        self.sessions_modal_open = false;
        self.model_modal_open = true;
        self.model_filter.clear();
        self.model_error = None;
        self.model_loading = true;

        let mut models: Vec<String> = DEFAULT_MODELS.iter().map(|m| (*m).to_string()).collect();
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
        self.scroll = 0;
        self.auto_scroll = true;
        self.last_max_scroll.set(0);
        self.push_system_message("Conversation cleared.");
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
    }

    /// Toggles expand/collapse state across all tool cards in the transcript.
    /// If any tool card is collapsed, all are expanded; otherwise all are collapsed.
    pub fn toggle_tool_cards(&mut self) {
        let any_collapsed = self
            .messages
            .iter()
            .filter_map(|m| m.tool.as_ref())
            .any(|card| card.collapsed);

        let target_collapsed = !any_collapsed;
        for msg in &mut self.messages {
            if let Some(card) = &mut msg.tool {
                card.collapsed = target_collapsed;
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
                self.messages.push(ChatMessage::new(Role::Assistant, ""));
            }
            AgentEvent::StateChanged(state) => {
                self.agent_state = state;
                match state {
                    AgentState::Idle => {
                        self.is_streaming = false;
                        self.status = "Idle".into();
                        self.pending_approval = None;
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
                    }
                    AgentState::Error => {
                        self.is_streaming = false;
                        self.status = "Error".into();
                        self.pending_approval = None;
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
            AgentEvent::TextDelta(chunk) => {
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
                    output: None,
                    is_error: false,
                    collapsed,
                }));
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
                    card.output = Some(output);
                    card.is_error = is_error;
                } else {
                    let collapsed = name != "edit_file";
                    self.messages.push(ChatMessage::tool_card(ToolCard {
                        id,
                        name,
                        arguments: String::new(),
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
            AgentEvent::ProviderChanged { model, is_mock } => {
                self.model = model.clone();
                self.is_mock = is_mock;
                self.context_window = context_window_for_model(&model);
                let msg = if is_mock {
                    format!("Switched to mock provider ({model}).")
                } else {
                    format!("Connected to {model}.")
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
                if let Some(last) = self.messages.last_mut()
                    && last.role == Role::Assistant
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

    pub fn scroll_up_by(&mut self, lines: u16) {
        if self.auto_scroll {
            self.scroll = self.last_max_scroll.get();
            self.auto_scroll = false;
        }
        self.scroll = self.scroll.saturating_sub(lines);
    }

    pub fn scroll_down_by(&mut self, lines: u16) {
        let max = self.last_max_scroll.get();
        let next = self.scroll.saturating_add(lines);
        if next >= max {
            self.scroll = max;
            self.auto_scroll = true;
        } else {
            self.scroll = next;
        }
    }

    pub fn scroll_to_top(&mut self) {
        self.scroll = 0;
        self.auto_scroll = false;
    }

    pub fn scroll_to_bottom(&mut self) {
        self.scroll = self.last_max_scroll.get();
        self.auto_scroll = true;
    }

    /// Draws the entire TUI frame from current state (Transcript + Status Bar + Input + optional modal).
    pub fn draw(&self, frame: &mut Frame) {
        let chunks = Layout::default()
            .direction(Direction::Vertical)
            .constraints([
                Constraint::Min(1),
                Constraint::Length(1),
                Constraint::Length(5),
            ])
            .split(frame.area());

        let transcript_area = chunks[0];
        let status_area = chunks[1];
        let input_area = chunks[2];

        // 1. Transcript pane
        let mut lines: Vec<Line> = Vec::new();
        for msg in &self.messages {
            if let Some(card) = &msg.tool {
                render_tool_card(card, &mut lines);
                lines.push(Line::from(""));
                continue;
            }

            let (label, color) = match msg.role {
                Role::User => ("You: ", Color::Cyan),
                Role::Assistant => ("ruy: ", Color::Green),
                Role::System => ("sys: ", Color::Yellow),
                Role::Tool => ("tool: ", Color::Magenta),
            };

            let prefix = Span::styled(
                label,
                Style::default().fg(color).add_modifier(Modifier::BOLD),
            );

            match msg.role {
                Role::Assistant => {
                    let md_lines = markdown::render_markdown(&msg.content);
                    if md_lines.is_empty() {
                        lines.push(Line::from(prefix));
                    } else {
                        for (i, md_line) in md_lines.into_iter().enumerate() {
                            let mut spans = Vec::with_capacity(md_line.spans.len() + 1);
                            if i == 0 {
                                spans.push(prefix.clone());
                            } else {
                                spans.push(Span::raw("     "));
                            }
                            spans.extend(md_line.spans);
                            lines.push(Line::from(spans));
                        }
                    }
                }
                Role::System => {
                    let sys_style = Style::default().fg(Color::Yellow);
                    let mut msg_lines = msg.content.split('\n');
                    let first = msg_lines.next().unwrap_or("");
                    lines.push(Line::from(vec![prefix, Span::styled(first, sys_style)]));
                    for continuation in msg_lines {
                        lines.push(Line::from(Span::styled(
                            format!("     {continuation}"),
                            sys_style,
                        )));
                    }
                }
                Role::User | Role::Tool => {
                    let mut msg_lines = msg.content.split('\n');
                    let first = msg_lines.next().unwrap_or("");
                    lines.push(Line::from(vec![prefix, Span::raw(first)]));
                    for continuation in msg_lines {
                        lines.push(Line::from(format!("     {continuation}")));
                    }
                }
            }
            lines.push(Line::from(""));
        }

        let inner_width = transcript_area.width.saturating_sub(2) as usize;
        let inner_height = transcript_area.height.saturating_sub(2) as usize;
        let total_visual_lines = wrapped_line_count(&lines, inner_width);
        let max_scroll = total_visual_lines
            .saturating_sub(inner_height)
            .min(u16::MAX as usize) as u16;
        self.last_max_scroll.set(max_scroll);
        let effective_scroll = if self.auto_scroll {
            max_scroll
        } else {
            self.scroll.min(max_scroll)
        };

        let transcript = Paragraph::new(lines)
            .block(Block::default().borders(Borders::ALL).title(" ruy "))
            .wrap(Wrap { trim: false })
            .scroll((effective_scroll, 0));
        frame.render_widget(transcript, transcript_area);

        // 2. Status bar
        let model_label = if self.is_mock {
            format!("{} [mock]", self.model)
        } else {
            self.model.clone()
        };
        let dim = Style::default().fg(Color::DarkGray);
        let mut left_parts = vec![format!("{model_label} | {}", self.status)];
        if let Some(ttft) = self.ttft_ms {
            left_parts.push(format!("TTFT: {ttft}ms"));
        }
        if self.prompt_tokens.is_some() || self.completion_tokens.is_some() {
            let p = self.prompt_tokens.unwrap_or(0);
            let c = self.completion_tokens.unwrap_or(0);
            left_parts.push(format!("tok: {p}/{c}"));
        }
        if let Some(cost) = self.total_cost_usd {
            left_parts.push(format!("${cost:.4}"));
        }
        let (ctx_bar, ctx_color) = self.format_context_bar();
        let status_line = Line::from(vec![
            Span::styled(format!(" {} | ", left_parts.join(" | ")), dim),
            Span::styled(ctx_bar, Style::default().fg(ctx_color)),
            Span::styled(
                " | Ctrl+O: tools | Up/Down: history | PgUp/PgDn: scroll | /help: commands | Ctrl+C: cancel/quit",
                dim,
            ),
        ]);
        let status = Paragraph::new(status_line);
        frame.render_widget(status, status_area);

        // 3. Multi-line input box
        let input_title = if self.is_streaming {
            " Input (busy — Ctrl+C/Esc to cancel) "
        } else {
            " Input "
        };
        let input_widget = Paragraph::new(self.input.as_str())
            .block(Block::default().borders(Borders::ALL).title(input_title))
            .wrap(Wrap { trim: false });
        frame.render_widget(input_widget, input_area);

        if let Some(approval) = &self.pending_approval {
            self.draw_approval_modal(frame, approval);
        } else if self.api_key_modal_open {
            self.draw_api_key_modal(frame);
        } else if self.model_modal_open {
            self.draw_model_modal(frame);
        } else if self.sessions_modal_open {
            self.draw_sessions_modal(frame);
        } else {
            // Place the terminal cursor at the end of the current input text
            let input_lines: Vec<&str> = self.input.split('\n').collect();
            let line_idx = input_lines.len().saturating_sub(1) as u16;
            let col_idx = input_lines
                .last()
                .map(|l| l.chars().count())
                .unwrap_or(0) as u16;

            let cursor_x = (input_area.x + 1 + col_idx)
                .min(input_area.right().saturating_sub(2));
            let cursor_y = (input_area.y + 1 + line_idx)
                .min(input_area.bottom().saturating_sub(2));
            frame.set_cursor_position(Position::new(cursor_x, cursor_y));
        }
    }

    fn draw_api_key_modal(&self, frame: &mut Frame) {
        let popup_height = if self.api_key_error.is_some() { 9 } else { 8 };
        let popup_area = centered_rect(68, popup_height, frame.area());

        frame.render_widget(Clear, popup_area);

        let block = Block::default()
            .borders(Borders::ALL)
            .border_style(Style::default().fg(Color::Cyan))
            .title(" API Key Setup ");
        let inner = block.inner(popup_area);
        frame.render_widget(block, popup_area);

        let masked = "•".repeat(self.api_key_input.chars().count());
        let mut lines = vec![
            Line::from("Enter your AI_GATEWAY_API_KEY:"),
            Line::from(""),
            Line::from(vec![
                Span::styled("> ", Style::default().fg(Color::Cyan)),
                Span::raw(masked.as_str()),
            ]),
            Line::from(""),
        ];

        if let Some(err) = &self.api_key_error {
            lines.push(Line::from(Span::styled(
                err.as_str(),
                Style::default().fg(Color::Red),
            )));
        }

        lines.push(Line::from(Span::styled(
            "Enter: save to ~/.config/ruy/.env & connect | Esc: cancel",
            Style::default().fg(Color::DarkGray),
        )));

        let body = Paragraph::new(lines).wrap(Wrap { trim: false });
        frame.render_widget(body, inner);

        let input_len = self.api_key_input.chars().count() as u16;
        let cursor_x = (inner.x + 2 + input_len).min(inner.right().saturating_sub(1));
        let cursor_y = (inner.y + 2).min(inner.bottom().saturating_sub(1));
        frame.set_cursor_position(Position::new(cursor_x, cursor_y));
    }

    fn draw_model_modal(&self, frame: &mut Frame) {
        let popup_area = centered_rect(72, 16, frame.area());

        frame.render_widget(Clear, popup_area);

        let block = Block::default()
            .borders(Borders::ALL)
            .border_style(Style::default().fg(Color::Cyan))
            .title(" Select Model ");
        let inner = block.inner(popup_area);
        frame.render_widget(block, popup_area);

        let filter_label = "Filter / custom ID: ";
        let mut lines = vec![Line::from(vec![
            Span::styled(filter_label, Style::default().fg(Color::Cyan)),
            Span::raw(self.model_filter.as_str()),
        ])];

        let filtered = self.filtered_models();
        if self.model_loading {
            lines.push(Line::from(Span::styled(
                "Loading live models from Vercel AI Gateway...",
                Style::default().fg(Color::DarkGray),
            )));
        } else {
            lines.push(Line::from(Span::styled(
                format!("{} / {} models", filtered.len(), self.model_list.len()),
                Style::default().fg(Color::DarkGray),
            )));
        }

        let error_rows = u16::from(self.model_error.is_some());
        let reserved_rows = 2 + 1 + error_rows;
        let list_height = inner.height.saturating_sub(reserved_rows) as usize;

        let mut rendered_rows = 0usize;

        if filtered.is_empty() {
            let typed = self.model_filter.trim();
            if !typed.is_empty() && list_height > 0 {
                lines.push(Line::from(Span::styled(
                    format!("Enter: use custom model '{typed}'"),
                    Style::default().fg(Color::Yellow),
                )));
                rendered_rows = 1;
            } else if list_height > 0 {
                lines.push(Line::from(Span::styled(
                    "No models available.",
                    Style::default().fg(Color::DarkGray),
                )));
                rendered_rows = 1;
            }
        } else if list_height > 0 {
            let selected = self.model_selected.min(filtered.len() - 1);
            let scroll_offset = if selected >= list_height {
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

                let prefix_style = if is_selected {
                    Style::default()
                        .fg(Color::Cyan)
                        .add_modifier(Modifier::BOLD)
                } else {
                    Style::default()
                };
                let model_style = if is_selected {
                    Style::default().add_modifier(Modifier::BOLD)
                } else {
                    Style::default()
                };

                let mut spans = vec![
                    Span::styled(if is_selected { "> " } else { "  " }, prefix_style),
                    Span::styled(*model, model_style),
                ];
                if is_active {
                    spans.push(Span::styled(" (active)", Style::default().fg(Color::Green)));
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
                err.as_str(),
                Style::default().fg(Color::Red),
            )));
        }

        lines.push(Line::from(Span::styled(
            "Up/Down: navigate | Enter: select | Esc: cancel",
            Style::default().fg(Color::DarkGray),
        )));

        let body = Paragraph::new(lines);
        frame.render_widget(body, inner);

        if inner.width > 0 && inner.height > 0 {
            let filter_len = (filter_label.chars().count() + self.model_filter.chars().count()) as u16;
            let cursor_x = (inner.x + filter_len).min(inner.right().saturating_sub(1));
            let cursor_y = inner.y.min(inner.bottom().saturating_sub(1));
            frame.set_cursor_position(Position::new(cursor_x, cursor_y));
        }
    }

    fn draw_approval_modal(&self, frame: &mut Frame, approval: &PendingApproval) {
        let (border_color, badge_label, badge_color) = match approval.risk {
            RiskLevel::Dangerous => (Color::Red, "[DANGEROUS]", Color::Red),
            RiskLevel::Write => (Color::Yellow, "[WRITE]", Color::Yellow),
            RiskLevel::Execute => (Color::Yellow, "[EXECUTE]", Color::Yellow),
            RiskLevel::ReadOnly => (Color::Cyan, "[READ-ONLY]", Color::Cyan),
        };

        let arg_lines = format_approval_arguments(&approval.tool_name, &approval.arguments);
        // Header + blank + arg lines + blank + 3 options + blank + hints + 2 borders.
        let desired_height = (1 + 1 + arg_lines.len() + 1 + 3 + 1 + 1 + 2) as u16;
        let max_height = frame.area().height.saturating_sub(2).max(10);
        let popup_area = centered_rect(76, desired_height.min(max_height), frame.area());

        frame.render_widget(Clear, popup_area);

        let block = Block::default()
            .borders(Borders::ALL)
            .border_style(Style::default().fg(border_color))
            .title(" Approval Required ");
        let inner = block.inner(popup_area);
        frame.render_widget(block, popup_area);

        let mut lines = vec![
            Line::from(vec![
                Span::raw("Tool: "),
                Span::styled(
                    approval.tool_name.as_str(),
                    Style::default().add_modifier(Modifier::BOLD),
                ),
                Span::raw(" "),
                Span::styled(
                    badge_label,
                    Style::default()
                        .fg(badge_color)
                        .add_modifier(Modifier::BOLD),
                ),
            ]),
            Line::from(""),
        ];

        for line in arg_lines {
            lines.push(Line::from(Span::styled(
                line,
                Style::default().fg(Color::Gray),
            )));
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
            let prefix = if is_selected { "> " } else { "  " };
            let style = if !*enabled {
                Style::default().fg(Color::DarkGray)
            } else if is_selected {
                Style::default().fg(*accent).add_modifier(Modifier::BOLD)
            } else {
                Style::default()
            };
            lines.push(Line::from(Span::styled(format!("{prefix}{label}"), style)));
        }

        lines.push(Line::from(""));
        lines.push(Line::from(Span::styled(
            "y/1: Allow once | a/2: Allow session | n/3/Esc: Deny | Up/Down + Enter | Ctrl+C: cancel",
            Style::default().fg(Color::DarkGray),
        )));

        let body = Paragraph::new(lines).wrap(Wrap { trim: false });
        frame.render_widget(body, inner);
    }

    fn draw_sessions_modal(&self, frame: &mut Frame) {
        let popup_area = centered_rect(76, 16, frame.area());

        frame.render_widget(Clear, popup_area);

        let block = Block::default()
            .borders(Borders::ALL)
            .border_style(Style::default().fg(Color::Cyan))
            .title(" Sessions ");
        let inner = block.inner(popup_area);
        frame.render_widget(block, popup_area);

        let mut lines = vec![Line::from(Span::styled(
            format!("{} saved session(s)", self.session_list.len()),
            Style::default().fg(Color::DarkGray),
        ))];

        let list_height = inner.height.saturating_sub(2) as usize;
        let mut rendered_rows = 0usize;

        if self.session_list.is_empty() {
            if list_height > 0 {
                lines.push(Line::from(Span::styled(
                    "No saved sessions yet.",
                    Style::default().fg(Color::DarkGray),
                )));
                rendered_rows = 1;
            }
        } else if list_height > 0 {
            let selected = self.session_selected.min(self.session_list.len() - 1);
            let scroll_offset = if selected >= list_height {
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
                let prefix_style = if is_selected {
                    Style::default()
                        .fg(Color::Cyan)
                        .add_modifier(Modifier::BOLD)
                } else {
                    Style::default()
                };
                let title_style = if is_selected {
                    Style::default().add_modifier(Modifier::BOLD)
                } else {
                    Style::default()
                };
                let meta_style = Style::default().fg(Color::DarkGray);

                let max_title = inner.width.saturating_sub(36).max(16) as usize;
                let title = truncate_chars(&sess.title, max_title);
                lines.push(Line::from(vec![
                    Span::styled(if is_selected { "> " } else { "  " }, prefix_style),
                    Span::styled(title, title_style),
                    Span::styled(
                        format!("  ({} | {} msgs)", sess.model, sess.message_count),
                        meta_style,
                    ),
                ]));
                rendered_rows += 1;
            }
        }

        while rendered_rows < list_height {
            lines.push(Line::from(""));
            rendered_rows += 1;
        }

        lines.push(Line::from(Span::styled(
            "Up/Down: navigate | Enter: resume | Esc: cancel",
            Style::default().fg(Color::DarkGray),
        )));

        let body = Paragraph::new(lines);
        frame.render_widget(body, inner);
    }
}

fn wrapped_line_count(lines: &[Line<'_>], width: usize) -> usize {
    if width == 0 {
        return lines.len();
    }
    lines
        .iter()
        .map(|line| {
            let w = line.width();
            if w == 0 {
                1
            } else {
                w.div_ceil(width)
            }
        })
        .sum()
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

fn render_tool_card(card: &ToolCard, lines: &mut Vec<Line<'_>>) {
    let icon = if card.output.is_none() {
        "⏳ "
    } else if card.collapsed {
        "▶ "
    } else {
        "▼ "
    };

    let target = format_tool_target(&card.name, &card.arguments);
    let (status_label, status_color) = if card.output.is_none() {
        (" [running]", Color::Yellow)
    } else if card.is_error {
        (" [err]", Color::Red)
    } else {
        (" [ok]", Color::Green)
    };

    let mut header_spans = vec![
        Span::styled(
            format!("{icon}tool: {}({target})", card.name),
            Style::default()
                .fg(Color::Magenta)
                .add_modifier(Modifier::BOLD),
        ),
        Span::styled(
            status_label,
            Style::default()
                .fg(status_color)
                .add_modifier(Modifier::BOLD),
        ),
    ];

    if card.collapsed
        && let Some(output) = &card.output
    {
        let line_count = output.lines().count();
        let summary = if line_count == 1 {
            format!(" — {}", truncate_chars(output.trim(), 48))
        } else {
            format!(" — {line_count} lines")
        };
        header_spans.push(Span::styled(
            summary,
            Style::default().fg(Color::DarkGray),
        ));
    }

    lines.push(Line::from(header_spans));

    if card.collapsed {
        return;
    }

    let arg_summary = format_tool_args_summary(&card.name, &card.arguments);
    if !arg_summary.is_empty() {
        lines.push(Line::from(Span::styled(
            format!("  args: {arg_summary}"),
            Style::default().fg(Color::DarkGray),
        )));
    }

    if let Some(output) = &card.output {
        let is_diff = card.name == "edit_file" && !card.is_error && output.contains("@@ ");
        for line in output.split('\n') {
            let style = if is_diff {
                diff_line_style(line)
            } else if card.is_error {
                Style::default().fg(Color::Red)
            } else {
                Style::default().fg(Color::Gray)
            };
            lines.push(Line::from(Span::styled(
                format!("  {line}"),
                style,
            )));
        }
    }
}

fn diff_line_style(line: &str) -> Style {
    if line.starts_with("--- ") || line.starts_with("+++ ") {
        Style::default()
            .fg(Color::Yellow)
            .add_modifier(Modifier::BOLD)
    } else if line.starts_with("@@ ") {
        Style::default().fg(Color::Cyan)
    } else if line.starts_with('+') {
        Style::default().fg(Color::Green)
    } else if line.starts_with('-') {
        Style::default().fg(Color::Red)
    } else {
        Style::default().fg(Color::Gray)
    }
}

fn format_tool_target(name: &str, arguments: &str) -> String {
    if let Ok(value) = serde_json::from_str::<serde_json::Value>(arguments) {
        match name {
            "read_file" | "edit_file" | "list_dir" => {
                if let Some(path) = value.get("path").and_then(|v| v.as_str()) {
                    return truncate_chars(path, 50);
                }
                if name == "list_dir" {
                    return ".".into();
                }
            }
            "search" => {
                let pat = value.get("pattern").and_then(|v| v.as_str()).unwrap_or("");
                if let Some(path) = value.get("path").and_then(|v| v.as_str()) {
                    return truncate_chars(&format!("{pat} in {path}"), 50);
                }
                return truncate_chars(pat, 50);
            }
            "bash" => {
                if let Some(cmd) = value.get("command").and_then(|v| v.as_str()) {
                    let single_line = cmd.replace('\n', " ");
                    return truncate_chars(&single_line, 50);
                }
            }
            _ => {}
        }
    }
    truncate_chars(&arguments.replace('\n', " "), 50)
}

fn format_tool_args_summary(name: &str, arguments: &str) -> String {
    if arguments.trim().is_empty() {
        return String::new();
    }
    if name == "edit_file"
        && let Ok(value) = serde_json::from_str::<serde_json::Value>(arguments)
    {
        let path = value.get("path").and_then(|v| v.as_str()).unwrap_or("");
        let old_len = value
            .get("old_text")
            .and_then(|v| v.as_str())
            .map(str::len)
            .unwrap_or(0);
        let new_len = value
            .get("new_text")
            .and_then(|v| v.as_str())
            .map(str::len)
            .unwrap_or(0);
        let mode = if old_len == 0 {
            "create"
        } else if value
            .get("replace_all")
            .and_then(|v| v.as_bool())
            .unwrap_or(false)
        {
            "replace_all"
        } else {
            "replace"
        };
        return format!("path={path:?} ({mode} {old_len}B -> {new_len}B)");
    }
    truncate_chars(&arguments.replace('\n', " "), 120)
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
        assert_eq!(app.model_list.len(), DEFAULT_MODELS.len());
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
        assert_eq!(app.messages.len(), 2);
        let read_card = app.messages[1].tool.as_ref().unwrap();
        assert!(read_card.collapsed);
        assert!(read_card.output.is_none());

        app.on_agent_event(AgentEvent::ToolCallFinished {
            id: "c1".into(),
            name: "read_file".into(),
            output: "1 | pub mod ai;\n2 | pub mod core;".into(),
            is_error: false,
        });
        assert_eq!(app.messages.len(), 2);
        let read_card = app.messages[1].tool.as_ref().unwrap();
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
        let edit_card = app.messages[2].tool.as_ref().unwrap();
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
        assert!(!app.messages[1].tool.as_ref().unwrap().collapsed);
        assert!(!app.messages[2].tool.as_ref().unwrap().collapsed);

        // All expanded -> next toggle collapses all.
        app.toggle_tool_cards();
        assert!(app.messages[1].tool.as_ref().unwrap().collapsed);
        assert!(app.messages[2].tool.as_ref().unwrap().collapsed);

        // All collapsed -> next toggle expands all.
        app.toggle_tool_cards();
        assert!(!app.messages[1].tool.as_ref().unwrap().collapsed);
        assert!(!app.messages[2].tool.as_ref().unwrap().collapsed);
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
}
