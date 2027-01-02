use super::*;

impl AppState {
    pub fn apply_provider_switch(&mut self, name: &str) -> UiAction {
        let Some(preset) = find_preset(name) else {
            self.set_toast(format!("Unknown provider '{name}' · run /provider to list"));
            return UiAction::None;
        };
        let env = load_env_map();
        if !preset_has_key(&env, preset) {
            self.open_key_modal(preset.name);
            self.set_toast(format!("Enter {} for {}", preset.env_var, preset.name));
            return UiAction::None;
        }
        match build_config_for_preset(preset, None, None, &env) {
            Ok(cfg) => {
                self.provider = cfg.provider_name.clone();
                self.model = cfg.model.clone();
                self.configured = true;
                self.modal = None;
                self.set_toast(format!("Switched to {}/{}", self.provider, self.model));
                UiAction::Send(UserCommand::SetConfig(Box::new(cfg)))
            }
            Err(err) => {
                self.set_toast(err.to_string());
                UiAction::None
            }
        }
    }

    pub fn apply_model_switch(&mut self, model: &str) -> UiAction {
        let trimmed = model.trim();
        if trimmed.is_empty() {
            self.set_toast("Model name cannot be empty");
            return UiAction::None;
        }
        let Some(preset) = find_preset(&self.provider) else {
            self.set_toast("Select a provider first (/provider)");
            return UiAction::None;
        };
        let env = load_env_map();
        match build_config_for_preset(preset, Some(trimmed), None, &env) {
            Ok(cfg) => {
                self.model = cfg.model.clone();
                self.configured = true;
                self.modal = None;
                self.set_toast(format!("Model set to {}", self.model));
                UiAction::Send(UserCommand::SetConfig(Box::new(cfg)))
            }
            Err(_) => {
                self.model = trimmed.to_string();
                self.open_key_modal(preset.name);
                self.set_toast(format!("Set {} to activate {}", preset.env_var, trimmed));
                UiAction::None
            }
        }
    }

    pub fn apply_api_key(&mut self, provider_name: &str, key: &str, save: bool) -> UiAction {
        let trimmed = key.trim();
        if trimmed.is_empty() {
            self.set_toast("API key cannot be empty");
            return UiAction::None;
        }
        let Some(preset) = find_preset(provider_name) else {
            self.set_toast(format!("Unknown provider '{provider_name}'"));
            return UiAction::None;
        };
        let saved_note = if save {
            match save_env_var(preset.env_var, trimmed) {
                Ok(_) => " (saved to ~/.config/ruy/.env)",
                Err(err) => {
                    self.set_toast(format!("Key active for session; save failed: {err}"));
                    ""
                }
            }
        } else {
            " (session only)"
        };
        let model_override = (self.provider == preset.name).then_some(self.model.as_str());
        let env = load_env_map();
        match build_config_for_preset(preset, model_override, Some(trimmed), &env) {
            Ok(cfg) => {
                self.provider = cfg.provider_name.clone();
                self.model = cfg.model.clone();
                self.configured = true;
                self.modal = None;
                self.set_toast(format!(
                    "{} ready · {}{}",
                    self.provider, self.model, saved_note
                ));
                UiAction::Send(UserCommand::SetConfig(Box::new(cfg)))
            }
            Err(err) => {
                self.set_toast(err.to_string());
                UiAction::None
            }
        }
    }

    pub(crate) fn handle_modal_key(&mut self, key: KeyEvent) -> UiAction {
        let ctrl = key.modifiers.contains(KeyModifiers::CONTROL);
        let alt = key.modifiers.contains(KeyModifiers::ALT);
        if key.code == KeyCode::Esc || (ctrl && key.code == KeyCode::Char('c')) {
            if let Some(ActiveModal::ThemePicker { previous, .. }) = self.modal.take() {
                let _ = set_theme_by_name(previous);
            }
            return UiAction::None;
        }
        let Some(modal) = self.modal.take() else {
            return UiAction::None;
        };
        match modal {
            ActiveModal::CommandPalette {
                mut query,
                mut selected,
            } => {
                let list = filtered_palette(&query);
                if step_search_list(key.code, ctrl, alt, &mut query, &mut selected, list.len()) {
                    if let Some(&cmd) = list.get(selected) {
                        if cmd.takes_args {
                            self.input = format!("{} ", cmd.name);
                            self.cursor = self.input.len();
                            return UiAction::None;
                        }
                        return execute_slash_command(self, cmd.name);
                    }
                    return UiAction::None;
                }
                self.modal = Some(ActiveModal::CommandPalette { query, selected });
                UiAction::None
            }
            ActiveModal::ProviderPicker {
                mut query,
                mut selected,
            } => {
                let list = filtered_presets(&query);
                if step_search_list(key.code, ctrl, alt, &mut query, &mut selected, list.len()) {
                    return list
                        .get(selected)
                        .map_or(UiAction::None, |p| self.apply_provider_switch(p.name));
                }
                self.modal = Some(ActiveModal::ProviderPicker { query, selected });
                UiAction::None
            }
            ActiveModal::WebSearchPicker {
                mut query,
                mut selected,
            } => {
                let list = filtered_search_presets(&query);
                if step_search_list(key.code, ctrl, alt, &mut query, &mut selected, list.len()) {
                    return list
                        .get(selected)
                        .map_or(UiAction::None, |p| self.apply_web_provider(p.name));
                }
                self.modal = Some(ActiveModal::WebSearchPicker { query, selected });
                UiAction::None
            }
            ActiveModal::ThemePicker {
                mut query,
                mut selected,
                previous,
            } => {
                let list = filtered_themes(&query);
                if step_search_list(key.code, ctrl, alt, &mut query, &mut selected, list.len()) {
                    return list
                        .get(selected)
                        .map_or(UiAction::None, |t| self.apply_theme_switch(t.name, true));
                }
                let updated = filtered_themes(&query);
                if let Some(t) = updated.get(selected) {
                    let _ = set_theme_by_name(t.name);
                }
                self.modal = Some(ActiveModal::ThemePicker {
                    query,
                    selected,
                    previous,
                });
                UiAction::None
            }
            ActiveModal::SessionPicker {
                mut query,
                mut selected,
                sessions,
            } => {
                let list = filtered_sessions(&query, &sessions);
                if step_search_list(key.code, ctrl, alt, &mut query, &mut selected, list.len()) {
                    return list
                        .get(selected)
                        .copied()
                        .cloned()
                        .map_or(UiAction::None, |s| self.apply_session_switch(&s));
                }
                self.modal = Some(ActiveModal::SessionPicker {
                    query,
                    selected,
                    sessions,
                });
                UiAction::None
            }
            other @ (ActiveModal::ModePicker { .. }
            | ActiveModal::ReasoningPicker { .. }
            | ActiveModal::SkillPicker { .. }) => {
                handle_picker_modal_key(self, other, key.code, ctrl, alt)
            }
            ActiveModal::ModelPicker {
                mut query,
                mut selected,
                suggestions,
            } => {
                let list = filtered_models(&query, &suggestions);
                if step_search_list(key.code, ctrl, alt, &mut query, &mut selected, list.len()) {
                    let chosen = list.get(selected).copied().unwrap_or(&query).to_string();
                    return self.apply_model_switch(&chosen);
                }
                self.modal = Some(ActiveModal::ModelPicker {
                    query,
                    selected,
                    suggestions,
                });
                UiAction::None
            }
            ActiveModal::ApiKeyInput {
                provider_name,
                env_var,
                mut value,
                mut save_to_env,
                is_web,
            } => {
                match key.code {
                    KeyCode::Tab => save_to_env = !save_to_env,
                    KeyCode::Backspace => {
                        value.pop();
                    }
                    KeyCode::Char(ch) if !ctrl && !alt => value.push(ch),
                    KeyCode::Enter => {
                        return if is_web {
                            self.apply_web_key(&provider_name, &value, save_to_env)
                        } else {
                            self.apply_api_key(&provider_name, &value, save_to_env)
                        };
                    }
                    _ => {}
                }
                self.modal = Some(ActiveModal::ApiKeyInput {
                    provider_name,
                    env_var,
                    value,
                    save_to_env,
                    is_web,
                });
                UiAction::None
            }
            ActiveModal::RenameTab { tab_idx, mut value } => {
                match key.code {
                    KeyCode::Backspace => {
                        value.pop();
                    }
                    KeyCode::Char(ch) if !ctrl && !alt && value.chars().count() < 24 => {
                        value.push(ch);
                    }
                    KeyCode::Enter => {
                        let trimmed = value.trim().to_string();
                        if !trimmed.is_empty() {
                            return UiAction::RenameTab(tab_idx, trimmed);
                        }
                        return UiAction::None;
                    }
                    _ => {}
                }
                self.modal = Some(ActiveModal::RenameTab { tab_idx, value });
                UiAction::None
            }
        }
    }
}
