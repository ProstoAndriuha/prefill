use super::*;

impl AppState {
    pub(super) fn handle_composer_key(
        &mut self,
        code: KeyCode,
        ctrl: bool,
        alt: bool,
        shift: bool,
    ) -> UiAction {
        match code {
            KeyCode::Esc if self.is_busy() => {
                self.last_run_cancelled = true;
                UiAction::Send(UserCommand::Cancel)
            }
            KeyCode::Up => {
                if let Some(next) = move_cursor_vertical(&self.input, self.cursor, true) {
                    self.cursor = next;
                } else {
                    self.cycle_history(true);
                }
                UiAction::None
            }
            KeyCode::Down => {
                if let Some(next) = move_cursor_vertical(&self.input, self.cursor, false) {
                    self.cursor = next;
                } else {
                    self.cycle_history(false);
                }
                UiAction::None
            }
            KeyCode::Left if alt || ctrl => {
                self.cursor = prev_word_boundary(&self.input, self.cursor);
                UiAction::None
            }
            KeyCode::Right if alt || ctrl => {
                self.cursor = next_word_boundary(&self.input, self.cursor);
                UiAction::None
            }
            KeyCode::Left => {
                self.cursor = prev_char_boundary(&self.input, self.cursor);
                UiAction::None
            }
            KeyCode::Right => {
                self.cursor = next_char_boundary(&self.input, self.cursor);
                UiAction::None
            }
            KeyCode::Home => {
                self.cursor = 0;
                UiAction::None
            }
            KeyCode::End => {
                self.cursor = self.input.len();
                UiAction::None
            }
            KeyCode::Char('a') if ctrl => {
                self.cursor = 0;
                UiAction::None
            }
            KeyCode::Char('e') if ctrl => {
                self.cursor = self.input.len();
                UiAction::None
            }
            KeyCode::Char('u') if ctrl => {
                self.input.drain(..self.cursor);
                self.cursor = 0;
                UiAction::None
            }
            KeyCode::Char('w') if ctrl => {
                let idx = prev_word_boundary(&self.input, self.cursor);
                self.input.drain(idx..self.cursor);
                self.cursor = idx;
                UiAction::None
            }
            KeyCode::Char('k') if ctrl => {
                self.input.truncate(self.cursor);
                UiAction::None
            }
            KeyCode::Enter if alt || shift => {
                self.insert_char('\n');
                UiAction::None
            }
            KeyCode::Enter => self.submit_input(),
            KeyCode::Backspace => {
                self.delete_char_before();
                UiAction::None
            }
            KeyCode::Delete => {
                self.delete_char_at();
                UiAction::None
            }
            KeyCode::Char(ch) if !ctrl && !alt => {
                self.insert_char(ch);
                UiAction::None
            }
            _ => UiAction::None,
        }
    }

    pub(super) fn handle_approval_key(&mut self, key: KeyEvent, ctrl: bool, alt: bool) -> UiAction {
        if key.code == KeyCode::Esc || (ctrl && key.code == KeyCode::Char('c')) {
            self.pending_approval = None;
            self.last_run_cancelled = true;
            return UiAction::Send(UserCommand::Cancel);
        }
        match key.code {
            KeyCode::Char('y' | 'Y') if !ctrl && !alt => {
                self.pending_approval.take().map_or(UiAction::None, |a| {
                    UiAction::Send(UserCommand::Approve { tool_use_id: a.id })
                })
            }
            KeyCode::Char('a' | 'A') if !ctrl && !alt => {
                self.pending_approval.take().map_or(UiAction::None, |a| {
                    self.set_toast(format!("Allowed `{}` for this session", a.name));
                    UiAction::Send(UserCommand::ApproveSession { tool_use_id: a.id })
                })
            }
            KeyCode::Char('n' | 'N') if !ctrl && !alt => {
                let reason = Some("denied in TUI".to_string());
                self.pending_approval.take().map_or(UiAction::None, |a| {
                    UiAction::Send(UserCommand::Deny {
                        tool_use_id: a.id,
                        reason,
                    })
                })
            }
            _ => UiAction::None,
        }
    }

    pub(super) fn submit_as_steer(&mut self) -> UiAction {
        let text = self.input.trim().to_string();
        if text.is_empty() {
            return UiAction::None;
        }
        self.clear_input();
        self.dispatch_steer(text)
    }

    pub(super) fn submit_input(&mut self) -> UiAction {
        let matches = matching_commands(&self.input);
        let raw = if !matches.is_empty() && !matches.iter().any(|c| c.name == self.input.trim()) {
            let chosen = matches[self.cmd_selected.min(matches.len() - 1)];
            if chosen.takes_args {
                self.set_input(format!("{} ", chosen.name));
                return UiAction::None;
            }
            chosen.name.to_string()
        } else {
            self.input.trim().to_string()
        };

        if raw.is_empty() {
            return UiAction::None;
        }
        self.clear_input();

        if raw.starts_with('/') {
            return execute_slash_command(self, &raw);
        }
        if let Some(shell_cmd) = raw.strip_prefix('!') {
            let output = run_inline_shell(&self.workspace_root, shell_cmd);
            self.feed.push(FeedItem::System(output));
            return UiAction::None;
        }

        if self.is_busy() {
            self.queue.push_back(raw);
            let n = self.queue.len();
            self.set_toast(format!("Queued #{n} · Alt+↑ edit · Alt+S steer"));
            return UiAction::None;
        }

        self.record_history(&raw);
        self.feed.push(FeedItem::User(raw.clone()));
        self.scroll_offset = 0;
        self.auto_scroll = true;
        self.run_started_at = Some(Instant::now());
        self.last_run_cancelled = false;
        let blocks = build_prompt_blocks(&self.workspace_root, &raw);
        if blocks.len() > 1 {
            UiAction::Send(UserCommand::PromptWithBlocks(blocks))
        } else {
            UiAction::Send(UserCommand::Prompt(raw))
        }
    }
}
