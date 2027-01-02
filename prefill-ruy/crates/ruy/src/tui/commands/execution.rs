use super::*;

/// Returns matching slash commands when the composer is actively completing a `/` command.
pub fn matching_commands(input: &str) -> Vec<&'static SlashCommand> {
    if !input.starts_with('/') || input.contains(' ') || input.contains('\n') {
        return Vec::new();
    }
    let query = input.to_ascii_lowercase();
    SLASH_COMMANDS
        .iter()
        .filter(|cmd| cmd.name.starts_with(&query))
        .collect()
}

/// Executes a slash command against `AppState` and returns any outbound `UiAction`.
pub fn execute_slash_command(app: &mut AppState, raw: &str) -> UiAction {
    let trimmed = raw.trim();
    let (cmd, arg) = match trimmed.split_once(char::is_whitespace) {
        Some((c, rest)) => (c, rest.trim()),
        None => (trimmed, ""),
    };

    match cmd {
        "/help" => {
            app.feed.push(FeedItem::System(HELP_SUMMARY.to_string()));
            UiAction::None
        }
        "/quit" | "/exit" => UiAction::Quit,
        "/theme" => {
            if arg.is_empty() {
                app.open_theme_modal();
                UiAction::None
            } else {
                app.apply_theme_switch(arg, true)
            }
        }
        "/copy" => app.copy_last_response(arg.eq_ignore_ascii_case("code")),
        "/tools" => {
            app.toggle_tools();
            UiAction::None
        }
        "/provider" => {
            if arg.is_empty() {
                app.open_provider_modal();
                UiAction::None
            } else {
                app.apply_provider_switch(arg)
            }
        }
        "/model" => {
            if arg.is_empty() {
                app.open_model_modal();
                UiAction::None
            } else {
                app.apply_model_switch(arg)
            }
        }
        "/key" => {
            if arg.is_empty() {
                let provider = app.provider.clone();
                app.open_key_modal(&provider);
                UiAction::None
            } else {
                let provider = app.provider.clone();
                app.apply_api_key(&provider, arg, true)
            }
        }
        "/web" => {
            if arg.is_empty() {
                app.open_web_modal();
                UiAction::None
            } else if arg.eq_ignore_ascii_case("off") {
                app.web_provider = None;
                app.set_toast("Internet search disabled");
                UiAction::Send(UserCommand::SetWebSearch(None))
            } else {
                app.apply_web_provider(arg)
            }
        }
        "/thinking" => {
            app.toggle_thinking();
            UiAction::None
        }
        "/steer" => {
            if arg.is_empty() {
                app.set_toast("Usage: /steer <guidance> (or press Alt+S while busy)");
                return UiAction::None;
            }
            app.dispatch_steer(arg.to_string())
        }
        "/queue" => handle_queue_cmd(app, arg),
        "/reasoning" => handle_reasoning_cmd(app, arg),
        "/mode" => handle_mode_cmd(app, arg),
        "/rewind" => handle_rewind_cmd(app, arg),
        "/skills" => handle_skills_cmd(app),
        "/skill" => handle_skill_load_cmd(app, arg),
        "/sessions" => handle_sessions_cmd(app),
        "/new" => UiAction::NewTab,
        "/close" => UiAction::CloseTab,
        "/rename" => handle_rename_cmd(app, arg),
        "/tab" => handle_tab_cmd(app, arg),
        "/compact" => {
            if app.is_busy() {
                app.set_toast("Wait for current turn to finish before /compact");
                return UiAction::None;
            }
            app.set_toast("Compacting context…");
            UiAction::Send(UserCommand::Compact)
        }
        "/clear" => {
            if app.is_busy() {
                app.set_toast("Cancel the active run before /clear");
                return UiAction::None;
            }
            app.feed.clear();
            app.queue.clear();
            app.scroll_offset = 0;
            app.auto_scroll = true;
            app.set_toast("Conversation cleared");
            UiAction::Send(UserCommand::Clear)
        }
        _ => {
            app.set_toast(format!("Unknown command: {cmd} (try /help)"));
            UiAction::None
        }
    }
}

pub(super) fn handle_queue_cmd(app: &mut AppState, arg: &str) -> UiAction {
    if arg.eq_ignore_ascii_case("clear") {
        let count = app.queue.len();
        app.queue.clear();
        app.set_toast(format!("Cleared {count} queued prompt(s)"));
        return UiAction::None;
    }
    if app.queue.is_empty() {
        app.feed
            .push(FeedItem::System("Queue is empty.".to_string()));
    } else {
        let listing = app
            .queue
            .iter()
            .enumerate()
            .map(|(i, item)| format!("  [{}] {}", i + 1, item))
            .collect::<Vec<_>>()
            .join("\n");
        app.feed.push(FeedItem::System(format!(
            "Queued prompts ({}):\n{listing}",
            app.queue.len()
        )));
    }
    UiAction::None
}

pub(super) fn handle_reasoning_cmd(app: &mut AppState, arg: &str) -> UiAction {
    if arg.is_empty() {
        app.open_reasoning_modal();
        return UiAction::None;
    }
    match ReasoningEffort::parse(arg) {
        Ok(effort) => app.apply_reasoning_choice(effort),
        Err(_) => {
            app.set_toast("Expected: /reasoning off|low|medium|high");
            UiAction::None
        }
    }
}
