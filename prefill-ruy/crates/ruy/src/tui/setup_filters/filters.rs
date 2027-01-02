use super::*;

impl crate::tui::app::AppState {
    pub fn open_theme_modal(&mut self) {
        let current = active_theme().name;
        let selected = all_themes()
            .iter()
            .position(|t| t.name == current)
            .unwrap_or(0);
        self.modal = Some(crate::tui::setup::ActiveModal::ThemePicker {
            query: String::new(),
            selected,
            previous: current,
        });
    }

    pub fn apply_theme_switch(&mut self, name: &str, persist: bool) -> crate::tui::app::UiAction {
        let Some(theme) = set_theme_by_name(name) else {
            self.set_toast(format!("Unknown theme '{name}' · run /theme to browse"));
            return crate::tui::app::UiAction::None;
        };
        if persist {
            let _ = save_env_var("RUY_THEME", theme.name);
        }
        self.modal = None;
        self.set_toast(format!("Theme: {}", theme.label));
        crate::tui::app::UiAction::None
    }
}

/// Curated model suggestions per provider preset.
pub fn models_for_provider(provider: &str) -> Vec<&'static str> {
    match provider {
        "anthropic" => vec!["claude-sonnet-4-6", "claude-opus-4-6", "claude-haiku-4-5"],
        "openai" => vec!["gpt-4.1", "gpt-4.1-mini", "o3", "o4-mini"],
        "gemini" => vec!["gemini-2.5-pro", "gemini-2.5-flash"],
        "mistral" => vec!["mistral-large-latest", "codestral-latest"],
        "openrouter" => vec![
            "anthropic/claude-sonnet-4",
            "openai/gpt-4.1",
            "deepseek/deepseek-chat",
        ],
        "deepseek" => vec!["deepseek-chat", "deepseek-reasoner"],
        "xai" => vec!["grok-3", "grok-3-mini"],
        "gateway" => vec!["anthropic/claude-sonnet-4", "openai/gpt-4.1"],
        "opencode" => vec!["claude-sonnet-4-5", "gpt-4.1", "gemini-2.5-pro"],
        "opencode-go" => vec!["glm-5", "deepseek-v4.1-flash", "kimi-k2.5"],
        "ollama" => vec!["qwen2.5-coder:14b", "llama3.3", "deepseek-r1:14b"],
        _ => Vec::new(),
    }
}

pub fn filtered_presets(query: &str) -> Vec<&'static Preset> {
    let q = query.trim().to_ascii_lowercase();
    if q.is_empty() {
        return PRESETS.iter().collect();
    }
    PRESETS
        .iter()
        .filter(|p| {
            p.name.contains(&q)
                || p.default_model.to_ascii_lowercase().contains(&q)
                || p.aliases.iter().any(|a| a.contains(&q))
        })
        .collect()
}

pub fn filtered_models<'a>(query: &str, suggestions: &[&'a str]) -> Vec<&'a str> {
    let q = query.trim().to_ascii_lowercase();
    if q.is_empty() {
        return suggestions.to_vec();
    }
    suggestions
        .iter()
        .copied()
        .filter(|m| m.to_ascii_lowercase().contains(&q))
        .collect()
}

pub fn filtered_search_presets(query: &str) -> Vec<&'static SearchPreset> {
    let q = query.trim().to_ascii_lowercase();
    if q.is_empty() {
        return SEARCH_PRESETS.iter().collect();
    }
    SEARCH_PRESETS
        .iter()
        .filter(|p| p.name.contains(&q) || p.description.to_ascii_lowercase().contains(&q))
        .collect()
}

pub fn filtered_palette(query: &str) -> Vec<&'static SlashCommand> {
    let q = query.trim().to_ascii_lowercase();
    if q.is_empty() {
        return SLASH_COMMANDS.iter().collect();
    }
    SLASH_COMMANDS
        .iter()
        .filter(|c| c.name.contains(&q) || c.description.to_ascii_lowercase().contains(&q))
        .collect()
}

impl AppState {
    pub fn open_command_palette(&mut self) {
        self.modal = Some(ActiveModal::CommandPalette {
            query: String::new(),
            selected: 0,
        });
    }

    pub fn open_provider_modal(&mut self) {
        let selected = PRESETS
            .iter()
            .position(|p| p.name == self.provider)
            .unwrap_or(0);
        self.modal = Some(ActiveModal::ProviderPicker {
            query: String::new(),
            selected,
        });
    }

    pub fn open_model_modal(&mut self) {
        let suggestions = models_for_provider(&self.provider);
        let selected = suggestions
            .iter()
            .position(|&m| m == self.model)
            .unwrap_or(0);
        self.modal = Some(ActiveModal::ModelPicker {
            query: String::new(),
            selected,
            suggestions,
        });
    }

    pub fn open_key_modal(&mut self, provider_name: &str) {
        let preset = find_preset(provider_name).unwrap_or(&PRESETS[0]);
        self.modal = Some(ActiveModal::ApiKeyInput {
            provider_name: preset.name.to_string(),
            env_var: preset.env_var.to_string(),
            value: String::new(),
            save_to_env: true,
            is_web: false,
        });
    }

    pub fn open_web_modal(&mut self) {
        let selected = self
            .web_provider
            .as_deref()
            .and_then(|name| SEARCH_PRESETS.iter().position(|p| p.name == name))
            .unwrap_or(0);
        self.modal = Some(ActiveModal::WebSearchPicker {
            query: String::new(),
            selected,
        });
    }

    pub fn apply_web_provider(&mut self, name: &str) -> UiAction {
        let Some(preset) = find_search_preset(name) else {
            self.set_toast(format!(
                "Unknown search provider '{name}' (tavily/brave/exa/serper)"
            ));
            return UiAction::None;
        };
        let env = load_env_map();
        if let Some(key) = env
            .get(preset.env_var)
            .map(|v| v.trim())
            .filter(|v| !v.is_empty())
        {
            let cfg = WebSearchConfig::for_preset(preset, key);
            self.web_provider = Some(preset.name.to_string());
            self.modal = None;
            self.set_toast(format!("Internet search enabled ({})", preset.name));
            return UiAction::Send(UserCommand::SetWebSearch(Some(cfg)));
        }
        self.modal = Some(ActiveModal::ApiKeyInput {
            provider_name: preset.name.to_string(),
            env_var: preset.env_var.to_string(),
            value: String::new(),
            save_to_env: true,
            is_web: true,
        });
        self.set_toast(format!("Enter {} for {}", preset.env_var, preset.name));
        UiAction::None
    }

    pub fn apply_web_key(&mut self, provider_name: &str, key: &str, save: bool) -> UiAction {
        let trimmed = key.trim();
        if trimmed.is_empty() {
            self.set_toast("API key cannot be empty");
            return UiAction::None;
        }
        let Some(preset) = find_search_preset(provider_name) else {
            self.set_toast(format!("Unknown search provider '{provider_name}'"));
            return UiAction::None;
        };
        let note = if save && save_env_var(preset.env_var, trimmed).is_ok() {
            " (saved)"
        } else {
            " (session)"
        };
        let cfg = WebSearchConfig::for_preset(preset, trimmed);
        self.web_provider = Some(preset.name.to_string());
        self.modal = None;
        self.set_toast(format!("Web search ready: {}{}", preset.name, note));
        UiAction::Send(UserCommand::SetWebSearch(Some(cfg)))
    }

    pub fn open_session_modal(&mut self) {
        let sessions: Vec<SessionSummary> = list_sessions()
            .into_iter()
            .filter(|s| s.message_count > 0)
            .collect();
        if sessions.is_empty() {
            self.set_toast("No saved sessions yet (~/.local/share/ruy/sessions/)");
            return;
        }
        self.modal = Some(ActiveModal::SessionPicker {
            query: String::new(),
            selected: 0,
            sessions,
        });
    }

    pub fn open_rename_tab_modal(&mut self, tab_idx: usize) {
        let current = self
            .tab_badges
            .get(tab_idx)
            .map(|b| b.title.clone())
            .unwrap_or_default();
        self.modal = Some(ActiveModal::RenameTab {
            tab_idx,
            value: current,
        });
    }

    pub fn apply_session_switch(&mut self, summary: &SessionSummary) -> UiAction {
        match SessionStore::load_messages(&summary.path) {
            Ok(messages) => {
                self.feed.clear();
                self.queue.clear();
                self.streaming_text.clear();
                self.streaming_thinking.clear();
                self.pending_approval = None;
                self.scroll_offset = 0;
                self.auto_scroll = true;
                self.modal = None;
                self.needs_clear = true;
                restore_feed_from_messages(self, &messages);
                self.set_toast(format!("Resumed {} ({} msgs)", summary.id, messages.len()));
                UiAction::Send(UserCommand::LoadSession {
                    path: summary.path.clone(),
                    messages,
                })
            }
            Err(err) => {
                self.set_toast(format!("Resume failed: {err}"));
                UiAction::None
            }
        }
    }
}
