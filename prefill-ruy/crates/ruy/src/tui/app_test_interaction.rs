use super::*;

#[test]
pub(super) fn cursor_editing_slash_autocomplete_and_commands() {
    let mut app = new_app();
    type_str(&mut app, "hllo");
    app.handle_key(key(KeyCode::Left));
    app.handle_key(key(KeyCode::Left));
    app.handle_key(key(KeyCode::Left));
    app.handle_key(key(KeyCode::Char('e')));
    assert_eq!(app.input, "hello");

    app.handle_key(key(KeyCode::End));
    app.handle_key(ctrl('w'));
    assert!(app.input.is_empty());

    // Slash command Tab completion and execution.
    type_str(&mut app, "/reas");
    app.handle_key(key(KeyCode::Tab));
    assert_eq!(app.input, "/reasoning");
    type_str(&mut app, " high");
    assert_eq!(
        app.handle_key(key(KeyCode::Enter)),
        UiAction::Send(UserCommand::SetReasoning(ReasoningEffort::High))
    );
    assert_eq!(app.reasoning, ReasoningEffort::High);

    // Ctrl+T toggles thinking visibility.
    assert!(!app.show_thinking);
    app.handle_key(ctrl('t'));
    assert!(app.show_thinking);

    // /clear sends UserCommand::Clear and clears feed.
    app.feed.push(FeedItem::User("old".into()));
    type_str(&mut app, "/clear");
    assert_eq!(
        app.handle_key(key(KeyCode::Enter)),
        UiAction::Send(UserCommand::Clear)
    );
    assert!(app.feed.is_empty());

    // /quit exits cleanly.
    type_str(&mut app, "/quit");
    assert_eq!(app.handle_key(key(KeyCode::Enter)), UiAction::Quit);
}

#[test]
pub(super) fn provider_model_and_key_modals_work_end_to_end() {
    let mut app = new_app();

    // /provider opens provider picker; selecting ollama (local, no key required) switches live.
    type_str(&mut app, "/provider");
    assert_eq!(app.handle_key(key(KeyCode::Enter)), UiAction::None);
    assert!(app.modal.is_some());
    for _ in 0..20 {
        app.handle_key(key(KeyCode::Down));
    }
    let action = app.handle_key(key(KeyCode::Enter));
    assert!(matches!(action, UiAction::Send(UserCommand::SetConfig(_))));
    assert_eq!(app.provider, "ollama");
    assert!(app.modal.is_none());

    // /model opens model picker, arrowing picks a preset, Enter applies it.
    type_str(&mut app, "/model");
    app.handle_key(key(KeyCode::Enter));
    assert!(app.modal.is_some());
    app.handle_key(key(KeyCode::Down));
    let action = app.handle_key(key(KeyCode::Enter));
    assert!(matches!(action, UiAction::Send(UserCommand::SetConfig(_))));
    assert_eq!(app.model, "llama3.3");

    // /key opens masked key modal; Tab toggles save off (session-only) and paste fills key.
    type_str(&mut app, "/key");
    app.handle_key(key(KeyCode::Enter));
    assert!(app.modal.is_some());
    app.handle_key(key(KeyCode::Tab));
    app.paste_text("sk-session-only\n");
    let action = app.handle_key(key(KeyCode::Enter));
    assert!(matches!(action, UiAction::Send(UserCommand::SetConfig(_))));
    assert!(app.modal.is_none());
}

#[test]
pub(super) fn ctrl_c_cancels_when_busy_and_quits_when_idle() {
    let mut app = new_app();
    assert_eq!(app.handle_key(ctrl('c')), UiAction::Quit);

    app.handle_agent_event(AgentEvent::StateChanged(AgentState::Streaming));
    assert_eq!(
        app.handle_key(ctrl('c')),
        UiAction::Send(UserCommand::Cancel)
    );
    assert_eq!(
        app.handle_key(key(KeyCode::Esc)),
        UiAction::Send(UserCommand::Cancel)
    );
}

#[test]
pub(super) fn copy_tools_toggle_and_multiline_word_navigation() {
    let mut app = new_app();
    app.feed.push(FeedItem::Assistant(
        "Try this:\n```rust\nfn hi() {}\n```\nDone.".into(),
    ));

    // Ctrl+Y copies full response; /copy code copies fenced code block.
    assert!(matches!(app.handle_key(ctrl('y')), UiAction::Copy(t) if t.contains("Try this:")));
    type_str(&mut app, "/copy code");
    assert_eq!(
        app.handle_key(key(KeyCode::Enter)),
        UiAction::Copy("fn hi() {}".into())
    );

    // Ctrl+O and /tools toggle compact tool grouping.
    assert!(!app.show_all_tools);
    app.handle_key(ctrl('o'));
    assert!(app.show_all_tools);
    type_str(&mut app, "/tools");
    app.handle_key(key(KeyCode::Enter));
    assert!(!app.show_all_tools);

    // Multi-line Up/Down, Alt+Left/Right word nav, and Ctrl+U line clear.
    app.paste_text("alpha beta\ngamma delta");
    assert_eq!(app.cursor, app.input.len());
    app.handle_key(alt(KeyCode::Left));
    assert_eq!(&app.input[app.cursor..], "delta");
    app.handle_key(key(KeyCode::Up));
    assert_eq!(&app.input[app.cursor..], "beta\ngamma delta");
    app.handle_key(ctrl('u'));
    assert_eq!(app.input, "beta\ngamma delta");
}
