mod app;
mod commands;
mod markdown;
mod mentions;
mod terminal;

use std::sync::Arc;
use std::time::Duration;

use anyhow::Result;
use crossterm::event::{
    Event, EventStream, KeyCode, KeyEvent, KeyEventKind, KeyModifiers, MouseButton, MouseEvent,
    MouseEventKind,
};
use futures::StreamExt;
use tokio::sync::mpsc;

use crate::ai::{
    build_provider_for_kind, gateway, LlmProvider, MockProvider, ProviderKind, ReasoningEffort,
};
use crate::config;
use crate::core::{
    spawn_agent_with_options, AgentBudget, AgentOptions, PermissionDecision, RiskLevel,
    ToolExecutor, UserCommand,
};
use crate::session::SessionStore;
use crate::tools::{LocalSandbox, Sandbox};
use crate::tui::app::{App, TextSelection};
use crate::tui::terminal::TerminalGuard;

const HELP_TEXT: &str = "\
Slash commands:
  /model [id]    Open model picker or switch directly to <id>
  /provider [id] Switch AI provider (Anthropic, OpenAI, Gemini, Mistral, ...)
  /reasoning [l] Set reasoning effort (off, low, medium, high)
  /key           Configure API key for the active or chosen provider
  /clear         Clear conversation history (preserves system prompt)
  /cost          Show session model, turns, token usage, TTFT, and cost
  /copy [all]    Copy last assistant response (or full transcript) to clipboard
  /select        Toggle mouse capture to drag-select text natively (F2)
  /compact       Compact older conversation history to save context
  /sessions      Browse and resume saved sessions
  /rewind [n]    Rewind conversation by n user turns (default 1)
  /replay        Show step-by-step replay trace of active session
  /help          Show this help message

Keybindings:
  Enter          Send prompt (or run highlighted slash command)
  Tab            Autocomplete highlighted slash command
  Alt+Enter      Insert newline (Shift+Enter where supported)
  Up / Down      Navigate slash suggestions or cycle input history
  Shift+Up/Down  Scroll transcript up/down 1 line
  Mouse wheel    Scroll transcript or modal list (Option+drag selects on macOS)
  PgUp / PgDn    Scroll transcript up/down 5 lines (or Ctrl+U / Ctrl+D)
  Home / End     Jump to top / bottom of transcript (auto-follows at bottom)
  Ctrl+Y         Copy last assistant response to clipboard
  F2             Toggle mouse capture to drag-select text natively
  Ctrl+O         Toggle expand/collapse all tool cards
  Ctrl+T         Toggle expand/collapse all thinking blocks (^T thoughts)
  Ctrl+C / Esc   Dismiss suggestions, cancel active turn, or quit when idle
  @path/to/file  Attach workspace file content to prompt";

pub async fn run(
    provider: Arc<dyn LlmProvider>,
    tools: Arc<dyn ToolExecutor>,
    sandbox: Arc<LocalSandbox>,
    budget: AgentBudget,
    options: AgentOptions,
) -> Result<()> {
    let mut guard = TerminalGuard::enter()?;
    let mut app = App::with_provider(
        provider.model().to_string(),
        provider.is_mock(),
        provider.provider_kind(),
        provider.reasoning_effort(),
    );
    if let Some(name) = sandbox.root().file_name().and_then(|n| n.to_str()) {
        app.set_workspace_name(name);
    }
    let mut active_provider = Arc::clone(&provider);
    let session_store = options.session_store.clone();
    let mut handle = spawn_agent_with_options(provider, tools, budget, options);
    let mut terminal_events = EventStream::new();
    let (models_tx, mut models_rx) = mpsc::channel::<Result<Vec<String>, String>>(4);
    let mut spinner_interval = tokio::time::interval(Duration::from_millis(100));
    spinner_interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

    // Draw the initial frame before waiting for any events.
    guard.terminal.draw(|frame| {
        app.draw(frame);
        app.finish_frame_with_selection(frame);
    })?;

    while !app.should_quit {
        let mut should_redraw = true;

        tokio::select! {
            maybe_term_event = terminal_events.next() => {
                match maybe_term_event {
                    Some(Ok(Event::Key(key))) => {
                        if let Some(KeyAction::ToggleMouseCapture) = handle_key_event(
                            key,
                            &mut app,
                            &mut active_provider,
                            &sandbox,
                            session_store.as_deref(),
                            &handle.cmd_tx,
                            &models_tx,
                        )
                        .await?
                        {
                            toggle_mouse_selection(&mut app, &mut guard);
                        }
                    }
                    Some(Ok(Event::Mouse(mouse))) => {
                        should_redraw = handle_mouse_event(mouse, &mut app);
                    }
                    Some(Ok(Event::Resize(_, _))) => {
                        // Nothing to update in `App`; the redraw below adapts to the new size.
                    }
                    Some(Ok(_)) => {
                        should_redraw = false;
                    }
                    Some(Err(err)) => {
                        return Err(err.into());
                    }
                    None => {
                        app.should_quit = true;
                    }
                }
            }

            maybe_agent_event = handle.event_rx.recv() => {
                match maybe_agent_event {
                    Some(event) => app.on_agent_event(event),
                    None => {
                        // Agent background task exited unexpectedly.
                        app.should_quit = true;
                    }
                }
            }

            Some(models) = models_rx.recv() => {
                app.on_models_loaded(models);
            }

            _ = spinner_interval.tick(), if app.is_streaming || app.model_loading || app.copy_toast.is_some() => {
                let mut changed = false;
                if app.is_streaming || app.model_loading {
                    app.advance_spinner();
                    changed = true;
                }
                if app.clear_expired_copy_toast() {
                    changed = true;
                }
                should_redraw = changed;
            }
        }

        if should_redraw {
            guard.terminal.draw(|frame| {
                app.draw(frame);
                app.finish_frame_with_selection(frame);
            })?;
        }
    }

    // Drop the terminal event stream before restoring raw mode.
    drop(terminal_events);

    // Ask the background agent brain to shut down cleanly and wait for it.
    let _ = handle.cmd_tx.send(UserCommand::Quit).await;
    let _ = handle.task.await;

    // `guard` is dropped automatically here, restoring the user's normal shell.
    Ok(())
}

fn handle_mouse_event(mouse: MouseEvent, app: &mut App) -> bool {
    match mouse.kind {
        MouseEventKind::Down(MouseButton::Left) => {
            app.selection = Some(TextSelection {
                start: (mouse.column, mouse.row),
                end: (mouse.column, mouse.row),
            });
            true
        }
        MouseEventKind::Drag(MouseButton::Left) => {
            if let Some(ref mut sel) = app.selection {
                sel.end = (mouse.column, mouse.row);
                true
            } else {
                false
            }
        }
        MouseEventKind::Up(MouseButton::Left) => {
            if let Some(sel) = app.selection.take() {
                if sel.start != sel.end {
                    let text = app.extract_selected_text(sel);
                    if !text.is_empty() {
                        let count = text.chars().count();
                        match terminal::copy_to_clipboard(&text) {
                            Ok(()) => {
                                app.set_copy_toast(format!("✓ Copied {count} chars"));
                            }
                            Err(err) => {
                                app.set_copy_toast(format!("Copy failed: {err}"));
                            }
                        }
                    }
                } else {
                    app.toggle_message_at_row(mouse.row);
                }
                true
            } else {
                false
            }
        }
        MouseEventKind::ScrollUp => {
            if app.model_modal_open {
                app.model_select_prev();
            } else if app.provider_modal_open {
                app.provider_select_prev();
            } else if app.reasoning_modal_open {
                app.reasoning_select_prev();
            } else if app.sessions_modal_open {
                app.session_select_prev();
            } else if !app.has_open_modal() {
                app.scroll_by(-3);
            } else {
                return false;
            }
            true
        }
        MouseEventKind::ScrollDown => {
            if app.model_modal_open {
                app.model_select_next();
            } else if app.provider_modal_open {
                app.provider_select_next();
            } else if app.reasoning_modal_open {
                app.reasoning_select_next();
            } else if app.sessions_modal_open {
                app.session_select_next();
            } else if !app.has_open_modal() {
                app.scroll_by(3);
            } else {
                return false;
            }
            true
        }
        _ => false,
    }
}

enum KeyAction {
    ToggleMouseCapture,
}

async fn handle_key_event(
    key: KeyEvent,
    app: &mut App,
    active_provider: &mut Arc<dyn LlmProvider>,
    sandbox: &LocalSandbox,
    session_store: Option<&SessionStore>,
    cmd_tx: &mpsc::Sender<UserCommand>,
    models_tx: &mpsc::Sender<Result<Vec<String>, String>>,
) -> Result<Option<KeyAction>> {
    // Ignore key-release events so terminals that emit them don't double-type.
    if key.kind != KeyEventKind::Press {
        return Ok(None);
    }

    if app.pending_approval.is_some() {
        handle_approval_modal_key(key, app, cmd_tx).await?;
        return Ok(None);
    }

    if app.api_key_modal_open {
        handle_api_key_modal_key(key, app, active_provider, cmd_tx).await?;
        return Ok(None);
    }

    if app.provider_modal_open {
        handle_provider_modal_key(key, app, active_provider, cmd_tx).await?;
        return Ok(None);
    }

    if app.reasoning_modal_open {
        handle_reasoning_modal_key(key, app, active_provider, cmd_tx).await?;
        return Ok(None);
    }

    if app.model_modal_open {
        handle_model_modal_key(key, app, active_provider, cmd_tx).await?;
        return Ok(None);
    }

    if app.sessions_modal_open {
        handle_sessions_modal_key(key, app, cmd_tx).await?;
        return Ok(None);
    }

    let slash_open = !app.slash_suggestions().is_empty();

    match (key.code, key.modifiers) {
        (KeyCode::Char('c'), m) if m.contains(KeyModifiers::CONTROL) => {
            if app.is_streaming {
                let _ = cmd_tx.send(UserCommand::Cancel).await;
            } else {
                app.should_quit = true;
            }
        }
        (KeyCode::Char('o'), m) if m.contains(KeyModifiers::CONTROL) => {
            app.toggle_tool_cards();
        }
        (KeyCode::Char('t'), m) if m.contains(KeyModifiers::CONTROL) => {
            app.toggle_thinking_blocks();
        }
        (KeyCode::Char('y'), m) if m.contains(KeyModifiers::CONTROL) => {
            copy_last_assistant_response(app);
        }
        (KeyCode::F(2), _) => {
            return Ok(Some(KeyAction::ToggleMouseCapture));
        }
        (KeyCode::Char('u'), m) if m.contains(KeyModifiers::CONTROL) => {
            app.scroll_by(-5);
        }
        (KeyCode::Char('d'), m) if m.contains(KeyModifiers::CONTROL) => {
            app.scroll_by(5);
        }
        (KeyCode::PageUp, _) => app.scroll_by(-5),
        (KeyCode::PageDown, _) => app.scroll_by(5),
        (KeyCode::Up, m) if m.contains(KeyModifiers::SHIFT) => app.scroll_by(-1),
        (KeyCode::Down, m) if m.contains(KeyModifiers::SHIFT) => app.scroll_by(1),
        (KeyCode::Home, _) => app.scroll_to_top(),
        (KeyCode::End, _) => app.scroll_to_bottom(),
        (KeyCode::Tab, _) if slash_open => {
            app.slash_autocomplete();
        }
        (KeyCode::Esc, _) => {
            if slash_open {
                app.slash_dismissed = true;
            } else if app.is_streaming {
                let _ = cmd_tx.send(UserCommand::Cancel).await;
            }
        }
        (KeyCode::Enter, m)
            if m.contains(KeyModifiers::ALT) || m.contains(KeyModifiers::SHIFT) =>
        {
            app.input.push('\n');
            app.on_input_changed();
        }
        (KeyCode::Enter, _) => {
            if !app.is_streaming {
                if slash_open && let Some(cmd) = app.slash_selected_command() {
                    app.input = cmd.to_string();
                    app.slash_selected = 0;
                    app.slash_dismissed = false;
                }
                let trimmed = app.input.trim().to_string();
                if trimmed == "/key" {
                    app.input.clear();
                    app.on_input_changed();
                    app.open_api_key_modal();
                } else if trimmed == "/provider" {
                    app.input.clear();
                    app.on_input_changed();
                    app.open_provider_modal();
                } else if let Some(rest) = trimmed.strip_prefix("/provider ") {
                    app.input.clear();
                    app.on_input_changed();
                    let name = rest.trim();
                    if name.is_empty() {
                        app.open_provider_modal();
                    } else if let Some(kind) = ProviderKind::from_id(name) {
                        select_provider(kind, app, active_provider, cmd_tx).await?;
                    } else {
                        app.auto_scroll = true;
                        app.push_system_message(format!(
                            "Unknown provider '{name}'. Valid: anthropic, openai, gemini, mistral, openrouter, deepseek, xai, gateway, ollama."
                        ));
                    }
                } else if trimmed == "/reasoning" {
                    app.input.clear();
                    app.on_input_changed();
                    app.open_reasoning_modal();
                } else if let Some(rest) = trimmed.strip_prefix("/reasoning ") {
                    app.input.clear();
                    app.on_input_changed();
                    let val = rest.trim();
                    if val.is_empty() {
                        app.open_reasoning_modal();
                    } else if let Some(effort) = ReasoningEffort::from_str_lossy(val) {
                        switch_reasoning(effort, app, active_provider, cmd_tx).await?;
                    } else {
                        app.auto_scroll = true;
                        app.push_system_message(
                            "Usage: /reasoning [off|low|medium|high]".to_string(),
                        );
                    }
                } else if trimmed == "/model" {
                    app.input.clear();
                    app.on_input_changed();
                    open_model_picker(app, active_provider, models_tx);
                } else if let Some(rest) = trimmed.strip_prefix("/model ") {
                    app.input.clear();
                    app.on_input_changed();
                    let model_id = rest.trim();
                    if model_id.is_empty() {
                        open_model_picker(app, active_provider, models_tx);
                    } else {
                        switch_model(model_id, app, active_provider, cmd_tx).await?;
                    }
                } else if trimmed == "/help" {
                    app.input.clear();
                    app.on_input_changed();
                    app.auto_scroll = true;
                    app.push_system_message(HELP_TEXT);
                } else if trimmed == "/clear" {
                    app.input.clear();
                    app.on_input_changed();
                    cmd_tx.send(UserCommand::ClearHistory).await?;
                    app.clear_conversation();
                } else if trimmed == "/cost" {
                    app.input.clear();
                    app.on_input_changed();
                    app.auto_scroll = true;
                    app.push_system_message(app.format_cost_summary());
                } else if trimmed == "/copy" {
                    app.input.clear();
                    app.on_input_changed();
                    copy_last_assistant_response(app);
                } else if let Some(rest) = trimmed.strip_prefix("/copy ") {
                    app.input.clear();
                    app.on_input_changed();
                    let arg = rest.trim();
                    if arg.is_empty() {
                        copy_last_assistant_response(app);
                    } else if arg.eq_ignore_ascii_case("all") {
                        copy_full_transcript(app);
                    } else {
                        app.auto_scroll = true;
                        app.push_system_message("Usage: /copy [all]");
                    }
                } else if trimmed == "/select" {
                    app.input.clear();
                    app.on_input_changed();
                    return Ok(Some(KeyAction::ToggleMouseCapture));
                } else if trimmed == "/compact" {
                    app.input.clear();
                    app.on_input_changed();
                    app.auto_scroll = true;
                    cmd_tx.send(UserCommand::Compact).await?;
                } else if trimmed == "/sessions" {
                    app.input.clear();
                    app.on_input_changed();
                    if let Some(store) = session_store {
                        match store.list_sessions() {
                            Ok(sessions) => app.open_sessions_modal(sessions),
                            Err(err) => {
                                app.auto_scroll = true;
                                app.push_system_message(format!("Failed to list sessions: {err}"));
                            }
                        }
                    } else {
                        app.auto_scroll = true;
                        app.push_system_message("Session persistence is not enabled.");
                    }
                } else if trimmed == "/rewind" || trimmed.starts_with("/rewind ") {
                    app.input.clear();
                    app.on_input_changed();
                    app.auto_scroll = true;
                    let arg = trimmed.strip_prefix("/rewind").unwrap_or("").trim();
                    let steps_back = if arg.is_empty() {
                        Ok(1usize)
                    } else {
                        arg.parse::<usize>().ok().filter(|n| *n > 0).ok_or(())
                    };
                    match steps_back {
                        Ok(n) => {
                            cmd_tx.send(UserCommand::Rewind { steps_back: n }).await?;
                        }
                        Err(()) => {
                            app.push_system_message("Usage: /rewind [n] (positive integer).");
                        }
                    }
                } else if trimmed == "/replay" {
                    app.input.clear();
                    app.on_input_changed();
                    app.auto_scroll = true;
                    cmd_tx.send(UserCommand::Replay).await?;
                } else if trimmed.starts_with('/') {
                    let cmd = trimmed.split_whitespace().next().unwrap_or(&trimmed);
                    app.input.clear();
                    app.on_input_changed();
                    app.auto_scroll = true;
                    app.push_system_message(format!(
                        "Unknown command '{cmd}'. Type /help for available commands."
                    ));
                } else if let Some(prompt) = app.take_input() {
                    let expanded = mentions::expand_file_mentions(&prompt, sandbox);
                    if !expanded.attached_files.is_empty() {
                        app.push_system_message(format!(
                            "Attached: {}",
                            expanded.attached_files.join(", ")
                        ));
                    }
                    for warning in expanded.warnings {
                        app.push_system_message(format!("Warning: {warning}"));
                    }
                    cmd_tx
                        .send(UserCommand::SubmitPrompt(expanded.prompt_for_llm))
                        .await?;
                }
            }
        }
        (KeyCode::Backspace, _) => {
            app.input.pop();
            app.on_input_changed();
        }
        (KeyCode::Up, _) if slash_open => app.slash_select_prev(),
        (KeyCode::Down, _) if slash_open => app.slash_select_next(),
        (KeyCode::Up, _) => app.history_prev(),
        (KeyCode::Down, _) => app.history_next(),
        (KeyCode::Char(c), m) if !m.contains(KeyModifiers::CONTROL) => {
            app.input.push(c);
            app.on_input_changed();
        }
        _ => {}
    }

    Ok(None)
}

fn copy_last_assistant_response(app: &mut App) {
    app.auto_scroll = true;
    let Some(text) = app.last_assistant_text().map(ToOwned::to_owned) else {
        app.push_system_message("No assistant response to copy yet.");
        return;
    };
    let char_count = text.chars().count();
    match terminal::copy_to_clipboard(&text) {
        Ok(()) => {
            app.push_system_message(format!(
                "Copied last response to clipboard ({char_count} chars)."
            ));
        }
        Err(err) => {
            app.push_system_message(format!("Failed to copy to clipboard: {err}"));
        }
    }
}

fn copy_full_transcript(app: &mut App) {
    app.auto_scroll = true;
    let text = app.full_transcript_text();
    if text.is_empty() {
        app.push_system_message("Transcript is empty; nothing to copy.");
        return;
    }
    match terminal::copy_to_clipboard(&text) {
        Ok(()) => {
            app.push_system_message("Copied full transcript to clipboard.");
        }
        Err(err) => {
            app.push_system_message(format!("Failed to copy to clipboard: {err}"));
        }
    }
}

fn toggle_mouse_selection(app: &mut App, guard: &mut TerminalGuard) {
    let next = !app.mouse_capture_enabled;
    match guard.set_mouse_capture(next) {
        Ok(()) => {
            app.mouse_capture_enabled = next;
            app.auto_scroll = true;
            if next {
                app.push_system_message("Mouse wheel scrolling re-enabled.");
            } else {
                app.push_system_message(
                    "Text selection mode ON — drag with mouse to copy (press F2 to re-enable wheel scroll).",
                );
            }
        }
        Err(err) => {
            app.auto_scroll = true;
            app.push_system_message(format!("Failed to toggle mouse capture: {err}"));
        }
    }
}

fn open_model_picker(
    app: &mut App,
    active_provider: &Arc<dyn LlmProvider>,
    models_tx: &mpsc::Sender<Result<Vec<String>, String>>,
) {
    app.open_model_modal();
    let is_mock = app.is_mock;
    let provider = Arc::clone(active_provider);
    let tx = models_tx.clone();
    tokio::spawn(async move {
        let result = if is_mock {
            let base_url = std::env::var("AI_GATEWAY_BASE_URL")
                .ok()
                .filter(|v| !v.trim().is_empty())
                .unwrap_or_else(|| gateway::DEFAULT_BASE_URL.to_string());
            gateway::fetch_gateway_models(&base_url, None).await
        } else {
            provider.list_models().await
        };
        let _ = tx.send(result.map_err(|err| format!("{err:#}"))).await;
    });
}

async fn switch_model(
    model_id: &str,
    app: &mut App,
    active_provider: &mut Arc<dyn LlmProvider>,
    cmd_tx: &mpsc::Sender<UserCommand>,
) -> Result<bool> {
    let saved_path = match config::save_model(model_id) {
        Ok(path) => path,
        Err(err) => {
            if app.model_modal_open {
                app.model_error = Some(err.to_string());
            } else {
                app.push_system_message(format!("Failed to save model: {err}"));
            }
            return Ok(false);
        }
    };

    let chosen = model_id.trim().to_string();
    let new_provider: Arc<dyn LlmProvider> = if !app.is_mock {
        match build_provider_for_kind(app.provider_kind, Some(&chosen), app.reasoning_effort) {
            Ok(provider) => provider,
            Err(err) => {
                if app.model_modal_open {
                    app.model_error = Some(err.to_string());
                } else {
                    app.push_system_message(format!("Failed to reload provider: {err}"));
                }
                return Ok(false);
            }
        }
    } else {
        Arc::new(MockProvider::with_model(chosen.clone()))
    };

    *active_provider = Arc::clone(&new_provider);
    cmd_tx.send(UserCommand::SetProvider(new_provider)).await?;
    app.model = chosen.clone();
    app.push_system_message(format!(
        "Saved {}={} to {}.",
        config::MODEL_ENV,
        chosen,
        saved_path.display()
    ));
    Ok(true)
}

async fn handle_approval_modal_key(
    key: KeyEvent,
    app: &mut App,
    cmd_tx: &mpsc::Sender<UserCommand>,
) -> Result<()> {
    let Some(pending) = app.pending_approval.as_ref() else {
        return Ok(());
    };
    let id = pending.id.clone();
    let risk = pending.risk;

    let decision = match (key.code, key.modifiers) {
        (KeyCode::Char('c'), m) if m.contains(KeyModifiers::CONTROL) => {
            app.pending_approval = None;
            let _ = cmd_tx.send(UserCommand::Cancel).await;
            return Ok(());
        }
        (KeyCode::Char('y') | KeyCode::Char('Y') | KeyCode::Char('1'), m)
            if !m.contains(KeyModifiers::CONTROL) =>
        {
            Some(PermissionDecision::AllowOnce)
        }
        (KeyCode::Char('a') | KeyCode::Char('A') | KeyCode::Char('2'), m)
            if !m.contains(KeyModifiers::CONTROL) && risk != RiskLevel::Dangerous =>
        {
            Some(PermissionDecision::AllowSession)
        }
        (KeyCode::Char('n') | KeyCode::Char('N') | KeyCode::Char('3'), m)
            if !m.contains(KeyModifiers::CONTROL) =>
        {
            Some(PermissionDecision::Deny)
        }
        (KeyCode::Esc, _) => Some(PermissionDecision::Deny),
        (KeyCode::Up | KeyCode::Left, _) => {
            app.approval_select_prev();
            None
        }
        (KeyCode::Down | KeyCode::Right, _) => {
            app.approval_select_next();
            None
        }
        (KeyCode::Enter, _) => app
            .pending_approval
            .as_ref()
            .and_then(|p| p.decision_for_selected()),
        _ => None,
    };

    if let Some(decision) = decision {
        app.pending_approval = None;
        cmd_tx
            .send(UserCommand::ApprovalResponse { id, decision })
            .await?;
    }

    Ok(())
}

async fn select_provider(
    kind: ProviderKind,
    app: &mut App,
    active_provider: &mut Arc<dyn LlmProvider>,
    cmd_tx: &mpsc::Sender<UserCommand>,
) -> Result<()> {
    if kind != ProviderKind::Ollama && !kind.is_configured() {
        app.close_provider_modal();
        app.open_api_key_modal_for(kind);
        return Ok(());
    }

    let model = kind.default_model().to_string();
    if let Err(err) = config::save_provider(kind.id()) {
        app.close_provider_modal();
        app.push_system_message(format!("Failed to save provider: {err}"));
        return Ok(());
    }
    let _ = config::save_model(&model);

    match build_provider_for_kind(kind, Some(&model), app.reasoning_effort) {
        Ok(provider) => {
            *active_provider = Arc::clone(&provider);
            cmd_tx.send(UserCommand::SetProvider(provider)).await?;
            app.provider_kind = kind;
            app.model = model;
            app.is_mock = false;
            app.close_provider_modal();
        }
        Err(err) => {
            app.close_provider_modal();
            app.push_system_message(format!("Failed to connect to {}: {err}", kind.display_name()));
        }
    }

    Ok(())
}

async fn switch_reasoning(
    effort: ReasoningEffort,
    app: &mut App,
    active_provider: &mut Arc<dyn LlmProvider>,
    cmd_tx: &mpsc::Sender<UserCommand>,
) -> Result<()> {
    let saved_path = match config::save_reasoning_effort(effort.as_str()) {
        Ok(path) => path,
        Err(err) => {
            app.push_system_message(format!("Failed to save reasoning effort: {err}"));
            return Ok(());
        }
    };

    app.reasoning_effort = effort;
    if !app.is_mock {
        match build_provider_for_kind(app.provider_kind, Some(&app.model), effort) {
            Ok(provider) => {
                *active_provider = Arc::clone(&provider);
                cmd_tx.send(UserCommand::SetProvider(provider)).await?;
            }
            Err(err) => {
                app.push_system_message(format!("Failed to reload provider: {err}"));
                return Ok(());
            }
        }
    }

    app.auto_scroll = true;
    app.push_system_message(format!(
        "Reasoning effort set to '{}' (saved {}={} to {}).",
        effort.as_str(),
        config::REASONING_ENV,
        effort.as_str(),
        saved_path.display()
    ));
    Ok(())
}

async fn handle_provider_modal_key(
    key: KeyEvent,
    app: &mut App,
    active_provider: &mut Arc<dyn LlmProvider>,
    cmd_tx: &mpsc::Sender<UserCommand>,
) -> Result<()> {
    match (key.code, key.modifiers) {
        (KeyCode::Char('c'), m) if m.contains(KeyModifiers::CONTROL) => {
            app.should_quit = true;
        }
        (KeyCode::Esc, _) => {
            app.close_provider_modal();
        }
        (KeyCode::Up, _) => {
            app.provider_select_prev();
        }
        (KeyCode::Down, _) => {
            app.provider_select_next();
        }
        (KeyCode::Enter, _) => {
            let kind = app.chosen_provider_on_enter();
            select_provider(kind, app, active_provider, cmd_tx).await?;
        }
        _ => {}
    }

    Ok(())
}

async fn handle_reasoning_modal_key(
    key: KeyEvent,
    app: &mut App,
    active_provider: &mut Arc<dyn LlmProvider>,
    cmd_tx: &mpsc::Sender<UserCommand>,
) -> Result<()> {
    match (key.code, key.modifiers) {
        (KeyCode::Char('c'), m) if m.contains(KeyModifiers::CONTROL) => {
            app.should_quit = true;
        }
        (KeyCode::Esc, _) => {
            app.close_reasoning_modal();
        }
        (KeyCode::Up, _) => {
            app.reasoning_select_prev();
        }
        (KeyCode::Down, _) => {
            app.reasoning_select_next();
        }
        (KeyCode::Enter, _) => {
            let effort = app.chosen_reasoning_on_enter();
            app.close_reasoning_modal();
            switch_reasoning(effort, app, active_provider, cmd_tx).await?;
        }
        _ => {}
    }

    Ok(())
}

async fn handle_api_key_modal_key(
    key: KeyEvent,
    app: &mut App,
    active_provider: &mut Arc<dyn LlmProvider>,
    cmd_tx: &mpsc::Sender<UserCommand>,
) -> Result<()> {
    match (key.code, key.modifiers) {
        (KeyCode::Char('c'), m) if m.contains(KeyModifiers::CONTROL) => {
            app.should_quit = true;
        }
        (KeyCode::Esc, _) => {
            app.close_api_key_modal();
        }
        (KeyCode::Tab, _) => {
            app.cycle_api_key_provider();
        }
        (KeyCode::Enter, _) => {
            let trimmed = app.api_key_input.trim().to_string();
            if trimmed.is_empty() {
                app.api_key_error = Some("API key cannot be empty.".into());
                return Ok(());
            }

            let kind = app.api_key_provider;
            let Some(env_var) = kind.api_key_env() else {
                app.api_key_error = Some("Selected provider does not use an API key.".into());
                return Ok(());
            };

            let target_model = if app.is_mock || app.provider_kind != kind {
                kind.default_model().to_string()
            } else {
                app.model.clone()
            };

            match config::save_provider_api_key(env_var, &trimmed) {
                Ok(path) => {
                    let _ = config::save_provider(kind.id());
                    let _ = config::save_model(&target_model);
                    match build_provider_for_kind(kind, Some(&target_model), app.reasoning_effort) {
                        Ok(provider) => {
                            *active_provider = Arc::clone(&provider);
                            cmd_tx.send(UserCommand::SetProvider(provider)).await?;
                            app.provider_kind = kind;
                            app.model = target_model;
                            app.is_mock = false;
                            app.close_api_key_modal();
                            app.push_system_message(format!(
                                "Saved {} ({env_var}) to {}.",
                                kind.display_name(),
                                path.display()
                            ));
                        }
                        Err(err) => {
                            app.api_key_error = Some(err.to_string());
                        }
                    }
                }
                Err(err) => {
                    app.api_key_error = Some(err.to_string());
                }
            }
        }
        (KeyCode::Backspace, _) => {
            app.api_key_input.pop();
            app.api_key_error = None;
        }
        (KeyCode::Char(c), m) if !m.contains(KeyModifiers::CONTROL) => {
            app.api_key_input.push(c);
            app.api_key_error = None;
        }
        _ => {}
    }

    Ok(())
}

async fn handle_model_modal_key(
    key: KeyEvent,
    app: &mut App,
    active_provider: &mut Arc<dyn LlmProvider>,
    cmd_tx: &mpsc::Sender<UserCommand>,
) -> Result<()> {
    match (key.code, key.modifiers) {
        (KeyCode::Char('c'), m) if m.contains(KeyModifiers::CONTROL) => {
            app.should_quit = true;
        }
        (KeyCode::Esc, _) => {
            app.close_model_modal();
        }
        (KeyCode::Up, _) => {
            app.model_select_prev();
        }
        (KeyCode::Down, _) => {
            app.model_select_next();
        }
        (KeyCode::Enter, _) => {
            if let Some(chosen) = app.chosen_model_on_enter()
                && switch_model(&chosen, app, active_provider, cmd_tx).await?
            {
                app.close_model_modal();
            }
        }
        (KeyCode::Backspace, _) => {
            app.model_filter.pop();
            app.model_selected = 0;
            app.model_error = None;
        }
        (KeyCode::Char(c), m) if !m.contains(KeyModifiers::CONTROL) => {
            app.model_filter.push(c);
            app.model_selected = 0;
            app.model_error = None;
        }
        _ => {}
    }

    Ok(())
}

async fn handle_sessions_modal_key(
    key: KeyEvent,
    app: &mut App,
    cmd_tx: &mpsc::Sender<UserCommand>,
) -> Result<()> {
    match (key.code, key.modifiers) {
        (KeyCode::Char('c'), m) if m.contains(KeyModifiers::CONTROL) => {
            app.should_quit = true;
        }
        (KeyCode::Esc, _) => {
            app.close_sessions_modal();
        }
        (KeyCode::Up, _) => {
            app.session_select_prev();
        }
        (KeyCode::Down, _) => {
            app.session_select_next();
        }
        (KeyCode::Enter, _) => {
            if let Some(session_id) = app.chosen_session_on_enter() {
                app.close_sessions_modal();
                cmd_tx
                    .send(UserCommand::ResumeSession { session_id })
                    .await?;
            } else {
                app.close_sessions_modal();
            }
        }
        _ => {}
    }

    Ok(())
}
