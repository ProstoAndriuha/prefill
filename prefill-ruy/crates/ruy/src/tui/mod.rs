mod app;
mod markdown;
mod mentions;
mod terminal;

use std::sync::Arc;

use anyhow::Result;
use crossterm::event::{Event, EventStream, KeyCode, KeyEvent, KeyEventKind, KeyModifiers};
use futures::StreamExt;
use tokio::sync::mpsc;

use crate::ai::{gateway, LlmProvider, MockProvider, VercelGatewayProvider};
use crate::config;
use crate::core::{
    spawn_agent_with_options, AgentBudget, AgentOptions, PermissionDecision, RiskLevel,
    ToolExecutor, UserCommand,
};
use crate::session::SessionStore;
use crate::tools::LocalSandbox;
use crate::tui::app::App;
use crate::tui::terminal::TerminalGuard;

const HELP_TEXT: &str = "\
Slash commands:
  /model [id]    Open model picker or switch directly to <id>
  /key           Configure AI_GATEWAY_API_KEY
  /clear         Clear conversation history (preserves system prompt)
  /cost          Show session model, turns, token usage, TTFT, and cost
  /compact       Compact older conversation history to save context
  /sessions      Browse and resume saved sessions
  /rewind [n]    Rewind conversation by n user turns (default 1)
  /replay        Show step-by-step replay trace of active session
  /help          Show this help message

Keybindings:
  Enter          Send prompt
  Alt+Enter      Insert newline (Shift+Enter where supported)
  Up / Down      Cycle input history (preserves current draft)
  PgUp / PgDn    Scroll transcript up/down 5 lines (or Ctrl+U / Ctrl+D)
  Home / End     Jump to top / bottom of transcript (auto-follows at bottom)
  Ctrl+O         Toggle expand/collapse all tool cards
  Ctrl+C / Esc   Cancel active turn (or quit when idle)
  @path/to/file  Attach workspace file content to prompt";

pub async fn run(
    provider: Arc<dyn LlmProvider>,
    tools: Arc<dyn ToolExecutor>,
    sandbox: Arc<LocalSandbox>,
    budget: AgentBudget,
    session_store: Option<Arc<SessionStore>>,
) -> Result<()> {
    let mut guard = TerminalGuard::enter()?;
    let mut app = App::new(provider.model().to_string(), provider.is_mock());
    let mut active_provider = Arc::clone(&provider);
    let mut handle = spawn_agent_with_options(
        provider,
        tools,
        budget,
        AgentOptions {
            session_store: session_store.clone(),
            ..AgentOptions::default()
        },
    );
    let mut terminal_events = EventStream::new();
    let (models_tx, mut models_rx) = mpsc::channel::<Result<Vec<String>, String>>(4);

    // Draw the initial frame before waiting for any events.
    guard.terminal.draw(|frame| app.draw(frame))?;

    while !app.should_quit {
        tokio::select! {
            maybe_term_event = terminal_events.next() => {
                match maybe_term_event {
                    Some(Ok(Event::Key(key))) => {
                        handle_key_event(
                            key,
                            &mut app,
                            &mut active_provider,
                            &sandbox,
                            session_store.as_deref(),
                            &handle.cmd_tx,
                            &models_tx,
                        )
                        .await?;
                    }
                    Some(Ok(Event::Resize(_, _))) => {
                        // Nothing to update in `App`; the redraw below adapts to the new size.
                    }
                    Some(Ok(_)) => {}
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
        }

        guard.terminal.draw(|frame| app.draw(frame))?;
    }

    // Drop the terminal event stream before restoring raw mode.
    drop(terminal_events);

    // Ask the background agent brain to shut down cleanly and wait for it.
    let _ = handle.cmd_tx.send(UserCommand::Quit).await;
    let _ = handle.task.await;

    // `guard` is dropped automatically here, restoring the user's normal shell.
    Ok(())
}

async fn handle_key_event(
    key: KeyEvent,
    app: &mut App,
    active_provider: &mut Arc<dyn LlmProvider>,
    sandbox: &LocalSandbox,
    session_store: Option<&SessionStore>,
    cmd_tx: &mpsc::Sender<UserCommand>,
    models_tx: &mpsc::Sender<Result<Vec<String>, String>>,
) -> Result<()> {
    // Ignore key-release events so terminals that emit them don't double-type.
    if key.kind != KeyEventKind::Press {
        return Ok(());
    }

    if app.pending_approval.is_some() {
        return handle_approval_modal_key(key, app, cmd_tx).await;
    }

    if app.api_key_modal_open {
        return handle_api_key_modal_key(key, app, active_provider, cmd_tx).await;
    }

    if app.model_modal_open {
        return handle_model_modal_key(key, app, active_provider, cmd_tx).await;
    }

    if app.sessions_modal_open {
        return handle_sessions_modal_key(key, app, cmd_tx).await;
    }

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
        (KeyCode::Char('u'), m) if m.contains(KeyModifiers::CONTROL) => {
            app.scroll_up_by(5);
        }
        (KeyCode::Char('d'), m) if m.contains(KeyModifiers::CONTROL) => {
            app.scroll_down_by(5);
        }
        (KeyCode::PageUp, _) => app.scroll_up_by(5),
        (KeyCode::PageDown, _) => app.scroll_down_by(5),
        (KeyCode::Home, _) => app.scroll_to_top(),
        (KeyCode::End, _) => app.scroll_to_bottom(),
        (KeyCode::Esc, _) => {
            if app.is_streaming {
                let _ = cmd_tx.send(UserCommand::Cancel).await;
            }
        }
        (KeyCode::Enter, m)
            if m.contains(KeyModifiers::ALT) || m.contains(KeyModifiers::SHIFT) =>
        {
            app.input.push('\n');
        }
        (KeyCode::Enter, _) => {
            if !app.is_streaming {
                let trimmed = app.input.trim().to_string();
                if trimmed == "/key" {
                    app.input.clear();
                    app.open_api_key_modal();
                } else if trimmed == "/model" {
                    app.input.clear();
                    open_model_picker(app, active_provider, models_tx);
                } else if let Some(rest) = trimmed.strip_prefix("/model ") {
                    app.input.clear();
                    let model_id = rest.trim();
                    if model_id.is_empty() {
                        open_model_picker(app, active_provider, models_tx);
                    } else {
                        switch_model(model_id, app, active_provider, cmd_tx).await?;
                    }
                } else if trimmed == "/help" {
                    app.input.clear();
                    app.auto_scroll = true;
                    app.push_system_message(HELP_TEXT);
                } else if trimmed == "/clear" {
                    app.input.clear();
                    cmd_tx.send(UserCommand::ClearHistory).await?;
                    app.clear_conversation();
                } else if trimmed == "/cost" {
                    app.input.clear();
                    app.auto_scroll = true;
                    app.push_system_message(app.format_cost_summary());
                } else if trimmed == "/compact" {
                    app.input.clear();
                    app.auto_scroll = true;
                    cmd_tx.send(UserCommand::Compact).await?;
                } else if trimmed == "/sessions" {
                    app.input.clear();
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
                    app.auto_scroll = true;
                    cmd_tx.send(UserCommand::Replay).await?;
                } else if trimmed.starts_with('/') {
                    let cmd = trimmed.split_whitespace().next().unwrap_or(&trimmed);
                    app.input.clear();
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
        }
        (KeyCode::Up, _) => app.history_prev(),
        (KeyCode::Down, _) => app.history_next(),
        (KeyCode::Char(c), m) if !m.contains(KeyModifiers::CONTROL) => {
            app.input.push(c);
        }
        _ => {}
    }

    Ok(())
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
        match VercelGatewayProvider::from_env() {
            Ok(provider) => Arc::new(provider),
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
        (KeyCode::Enter, _) => {
            let trimmed = app.api_key_input.trim().to_string();
            if trimmed.is_empty() {
                app.api_key_error = Some("API key cannot be empty.".into());
                return Ok(());
            }

            match config::save_api_key(&trimmed) {
                Ok(path) => match VercelGatewayProvider::from_env() {
                    Ok(provider) => {
                        let provider: Arc<dyn LlmProvider> = Arc::new(provider);
                        *active_provider = Arc::clone(&provider);
                        cmd_tx.send(UserCommand::SetProvider(provider)).await?;
                        app.close_api_key_modal();
                        app.push_system_message(format!(
                            "Saved AI_GATEWAY_API_KEY to {}.",
                            path.display()
                        ));
                    }
                    Err(err) => {
                        app.api_key_error = Some(err.to_string());
                    }
                },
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
