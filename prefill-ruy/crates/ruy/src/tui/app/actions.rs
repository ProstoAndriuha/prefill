use super::*;

impl AppState {
    pub fn new(
        provider: impl Into<String>,
        model: impl Into<String>,
        workspace_name: impl Into<String>,
        reasoning: ReasoningEffort,
    ) -> Self {
        let model_str = model.into();
        let context_limit = context_limit_for(&model_str);
        Self {
            provider: provider.into(),
            model: model_str,
            web_provider: None,
            workspace_name: workspace_name.into(),
            workspace_root: PathBuf::from("."),
            workspace_files: Vec::new(),
            file_selected: 0,
            tab_badges: Vec::new(),
            skills: SkillRegistry::default(),
            permission_mode: PermissionMode::Interactive,
            reasoning,
            agent_state: AgentState::Idle,
            feed: Vec::new(),
            streaming_text: String::new(),
            streaming_thinking: String::new(),
            pending_approval: None,
            modal: None,
            configured: true,
            input: String::new(),
            cursor: 0,
            history: Vec::new(),
            history_idx: None,
            queue: VecDeque::new(),
            pending_steers: 0,
            show_thinking: false,
            show_all_tools: false,
            cmd_selected: 0,
            scroll_offset: 0,
            max_scroll: Cell::new(0),
            hit_map: RefCell::new(HitMap::default()),
            last_tab_click: None,
            needs_clear: false,
            auto_scroll: true,
            total_usage: TokenUsage::default(),
            context_limit,
            tool_calls: 0,
            tool_errors: 0,
            tick: 0,
            run_started_at: None,
            last_run_cancelled: false,
            toast: None,
            saw_turn_metrics: false,
        }
    }

    pub fn is_busy(&self) -> bool {
        self.agent_state != AgentState::Idle
    }

    /// Advances the UI tick and returns `true` if a toast expired (requiring a redraw).
    pub fn advance_tick(&mut self) -> bool {
        self.tick = self.tick.wrapping_add(1);
        if let Some((_, expires)) = &self.toast
            && self.tick >= *expires
        {
            self.toast = None;
            return true;
        }
        false
    }

    pub fn set_toast(&mut self, msg: impl Into<String>) {
        self.toast = Some((msg.into(), self.tick.saturating_add(TOAST_TICKS)));
    }

    pub fn toggle_thinking(&mut self) {
        self.show_thinking = !self.show_thinking;
        let label = if self.show_thinking {
            "Thinking blocks: expanded"
        } else {
            "Thinking blocks: collapsed"
        };
        self.set_toast(label);
    }

    pub fn toggle_tools(&mut self) {
        self.show_all_tools = !self.show_all_tools;
        let label = if self.show_all_tools {
            "Tool calls: expanded"
        } else {
            "Tool calls: compact"
        };
        self.set_toast(label);
    }

    pub fn cycle_reasoning(&mut self) -> UiAction {
        self.reasoning = match self.reasoning {
            ReasoningEffort::Off => ReasoningEffort::Low,
            ReasoningEffort::Low => ReasoningEffort::Medium,
            ReasoningEffort::Medium => ReasoningEffort::High,
            ReasoningEffort::High => ReasoningEffort::Off,
        };
        let label = match self.reasoning {
            ReasoningEffort::Off => "off",
            ReasoningEffort::Low => "low",
            ReasoningEffort::Medium => "medium",
            ReasoningEffort::High => "high",
        };
        self.set_toast(format!("Reasoning: {label}"));
        UiAction::Send(UserCommand::SetReasoning(self.reasoning))
    }

    pub fn scroll_lines(&mut self, up: bool, lines: u16) {
        let cap = self.max_scroll.get();
        if up {
            if cap == 0 {
                return;
            }
            self.auto_scroll = false;
            self.scroll_offset = self.scroll_offset.saturating_add(lines).min(cap);
        } else {
            self.scroll_offset = self.scroll_offset.saturating_sub(lines).min(cap);
            self.auto_scroll = self.scroll_offset == 0;
        }
    }

    pub fn handle_mouse_scroll(&mut self, up: bool) {
        self.scroll_lines(up, MOUSE_SCROLL_STEP);
    }

    pub fn paste_text(&mut self, text: &str) {
        let single = text.replace(['\r', '\n'], "");
        match &mut self.modal {
            Some(ActiveModal::ApiKeyInput { value, .. } | ActiveModal::RenameTab { value, .. }) => {
                value.push_str(single.trim());
                return;
            }
            Some(
                ActiveModal::ModelPicker {
                    query, selected, ..
                }
                | ActiveModal::ProviderPicker { query, selected }
                | ActiveModal::WebSearchPicker { query, selected }
                | ActiveModal::ThemePicker {
                    query, selected, ..
                }
                | ActiveModal::SessionPicker {
                    query, selected, ..
                }
                | ActiveModal::ModePicker { query, selected }
                | ActiveModal::ReasoningPicker { query, selected }
                | ActiveModal::SkillPicker {
                    query, selected, ..
                }
                | ActiveModal::CommandPalette { query, selected },
            ) => {
                query.push_str(single.trim());
                *selected = 0;
                return;
            }
            None => {}
        }
        let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
        self.input.insert_str(self.cursor, &normalized);
        self.cursor += normalized.len();
        self.history_idx = None;
    }

    /// Returns the most recent assistant message (or its last fenced code block when `code_only`).
    pub fn last_assistant_text(&self, code_only: bool) -> Option<String> {
        let text = self.feed.iter().rev().find_map(|item| match item {
            FeedItem::Assistant(t) if !t.trim().is_empty() => Some(t.as_str()),
            _ => None,
        })?;
        if !code_only {
            return Some(text.to_string());
        }
        crate::tui::commands_extra::extract_last_code_block(text).map(str::to_string)
    }

    /// Pops the next queued prompt when idle (unless the previous run was cancelled).
    pub fn pop_next_queued(&mut self) -> Option<UserCommand> {
        if self.is_busy() || self.last_run_cancelled {
            return None;
        }
        let next = self.queue.pop_front()?;
        self.record_history(&next);
        self.feed.push(FeedItem::User(next.clone()));
        self.scroll_offset = 0;
        self.auto_scroll = true;
        self.run_started_at = Some(Instant::now());
        Some(UserCommand::Prompt(next))
    }

    pub(crate) fn dispatch_steer(&mut self, text: String) -> UiAction {
        if self.is_busy() {
            self.pending_steers = self.pending_steers.saturating_add(1);
            self.set_toast("↳ Steer sent to active run");
            UiAction::Send(UserCommand::Steer(text))
        } else {
            self.record_history(&text);
            self.feed.push(FeedItem::User(text.clone()));
            self.scroll_offset = 0;
            self.auto_scroll = true;
            self.run_started_at = Some(Instant::now());
            self.last_run_cancelled = false;
            UiAction::Send(UserCommand::Prompt(text))
        }
    }

    pub fn cycle_permission_mode(&mut self) -> UiAction {
        self.permission_mode = self.permission_mode.cycle_next();
        self.set_toast(format!("Mode: {}", self.permission_mode.label()));
        UiAction::Send(UserCommand::SetPermissionMode(self.permission_mode))
    }

    pub(in super::super) fn record_history(&mut self, text: &str) {
        if self.history.last().map(String::as_str) != Some(text) {
            self.history.push(text.to_string());
            append_prompt_history(text);
        }
    }
}
