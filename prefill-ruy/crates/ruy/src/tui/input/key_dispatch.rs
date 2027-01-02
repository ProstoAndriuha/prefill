use super::*;

pub(super) const SCROLL_STEP: u16 = 6;

impl AppState {
    /// Processes a terminal key event and returns the resulting `UiAction`.
    pub fn handle_key(&mut self, key: KeyEvent) -> UiAction {
        if self.modal.is_some() {
            return self.handle_modal_key(key);
        }
        let ctrl = key.modifiers.contains(KeyModifiers::CONTROL);
        let alt = key.modifiers.contains(KeyModifiers::ALT);
        let shift = key.modifiers.contains(KeyModifiers::SHIFT);

        if key.code == KeyCode::PageUp
            || (ctrl && key.code == KeyCode::Char('u') && self.input.is_empty())
        {
            self.scroll_lines(true, SCROLL_STEP);
            return UiAction::None;
        }
        if key.code == KeyCode::PageDown || (ctrl && key.code == KeyCode::Char('d')) {
            self.scroll_lines(false, SCROLL_STEP);
            return UiAction::None;
        }
        if ctrl && key.code == KeyCode::Char('g') {
            self.scroll_offset = 0;
            self.auto_scroll = true;
            return UiAction::None;
        }
        if ctrl && key.code == KeyCode::Char('t') {
            self.toggle_thinking();
            return UiAction::None;
        }
        if ctrl && key.code == KeyCode::Char('o') {
            self.toggle_tools();
            return UiAction::None;
        }
        if ctrl && key.code == KeyCode::Char('y') {
            return self.copy_last_response(false);
        }
        if ctrl && key.code == KeyCode::Char('p') {
            self.open_command_palette();
            return UiAction::None;
        }
        if alt {
            match key.code {
                KeyCode::Char('m') => return self.cycle_permission_mode(),
                KeyCode::Char('t') => return UiAction::NewTab,
                KeyCode::Char('w') => return UiAction::CloseTab,
                KeyCode::Char('r') => {
                    let i = self.tab_badges.iter().position(|b| b.active).unwrap_or(0);
                    self.open_rename_tab_modal(i);
                    return UiAction::None;
                }
                KeyCode::Char(']') => return UiAction::NextTab,
                KeyCode::Char('[') => return UiAction::PrevTab,
                KeyCode::Char(c @ '1'..='9') => {
                    return UiAction::SwitchTab((c as u8 - b'1') as usize);
                }
                _ => {}
            }
        }
        if key.code == KeyCode::BackTab {
            return self.cycle_reasoning();
        }
        if self.pending_approval.is_some() {
            return self.handle_approval_key(key, ctrl, alt);
        }
        if ctrl && key.code == KeyCode::Char('c') {
            return if self.is_busy() {
                self.last_run_cancelled = true;
                UiAction::Send(UserCommand::Cancel)
            } else {
                UiAction::Quit
            };
        }
        if (alt || ctrl) && key.code == KeyCode::Char('s') {
            return self.submit_as_steer();
        }
        if alt && key.code == KeyCode::Up && self.input.is_empty() {
            if let Some(last) = self.queue.pop_back() {
                self.set_input(last);
                self.set_toast("Popped queued prompt to edit");
            }
            return UiAction::None;
        }

        if let Some(action) = self.handle_command_popup_key(key.code) {
            return action;
        }
        if let Some(action) = handle_file_popup_key(self, key.code) {
            return action;
        }

        self.handle_composer_key(key.code, ctrl, alt, shift)
    }

    pub(crate) fn copy_last_response(&mut self, code_only: bool) -> UiAction {
        match self.last_assistant_text(code_only) {
            Some(text) => {
                let label = if code_only {
                    "Copied last code block"
                } else {
                    "Copied last response"
                };
                self.set_toast(label);
                UiAction::Copy(text)
            }
            None => {
                let msg = if code_only {
                    "No code block found in last response"
                } else {
                    "No assistant response to copy yet"
                };
                self.set_toast(msg);
                UiAction::None
            }
        }
    }

    pub(super) fn handle_command_popup_key(&mut self, code: KeyCode) -> Option<UiAction> {
        let matches = matching_commands(&self.input);
        if matches.is_empty() {
            return None;
        }
        match code {
            KeyCode::Up => {
                self.cmd_selected = self.cmd_selected.saturating_sub(1);
                Some(UiAction::None)
            }
            KeyCode::Down => {
                self.cmd_selected = (self.cmd_selected + 1).min(matches.len() - 1);
                Some(UiAction::None)
            }
            KeyCode::Tab => {
                let chosen = matches[self.cmd_selected.min(matches.len() - 1)];
                let mut filled = chosen.name.to_string();
                if chosen.takes_args {
                    filled.push(' ');
                }
                self.set_input(filled);
                Some(UiAction::None)
            }
            KeyCode::Esc => {
                self.clear_input();
                Some(UiAction::None)
            }
            _ => None,
        }
    }
}
