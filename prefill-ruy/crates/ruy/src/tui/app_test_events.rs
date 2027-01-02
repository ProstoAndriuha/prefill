use super::*;

#[test]
pub(super) fn streaming_events_populate_feed_and_metrics_without_double_counting() {
    let mut app = new_app();
    app.handle_agent_event(AgentEvent::StateChanged(AgentState::Streaming));
    app.handle_agent_event(AgentEvent::ThinkingDelta("plan".into()));
    app.handle_agent_event(AgentEvent::TextDelta("Hello ".into()));
    app.handle_agent_event(AgentEvent::TextDelta("world".into()));
    assert_eq!(app.agent_state, AgentState::Streaming);
    assert_eq!(app.streaming_text, "Hello world");
    assert_eq!(app.feed, vec![FeedItem::Thinking("plan".into())]);

    app.handle_agent_event(AgentEvent::ToolStart {
        id: "t1".into(),
        name: "read_file".into(),
    });
    app.handle_agent_event(AgentEvent::ToolFinished(ToolOutput::ok(
        "t1",
        "line 1\nline 2",
    )));
    app.handle_agent_event(AgentEvent::SteerApplied("keep it short".into()));

    let usage = TokenUsage {
        input: 100,
        output: 50,
        cache_read: 400,
        cache_write: 0,
    };
    app.handle_agent_event(AgentEvent::TurnFinished(TurnMetrics {
        turn: 1,
        usage,
        tool_calls: 1,
        tool_errors: 0,
        ttft_ms: Some(12),
        duration_ms: 80,
    }));
    app.handle_agent_event(AgentEvent::Compacted {
        before_tokens: 5000,
        after_tokens: 2000,
    });
    app.handle_agent_event(AgentEvent::Done(RunSummary {
        final_text: "done".into(),
        metrics: RunMetrics {
            turns: 1,
            total_usage: usage,
            tool_calls: 1,
            tool_errors: 0,
            ..RunMetrics::default()
        },
    }));

    assert_eq!(app.agent_state, AgentState::Idle);
    assert_eq!(app.total_usage, usage);
    assert_eq!(app.tool_calls, 1);
    assert!(matches!(&app.feed[1], FeedItem::Assistant(t) if t == "Hello world"));
    assert!(matches!(
        &app.feed[2],
        FeedItem::Tool { id, done: true, is_error: false, preview, .. }
            if id == "t1" && preview == "line 1"
    ));
    assert_eq!(app.feed[3], FeedItem::Steer("keep it short".into()));
    assert!(matches!(&app.feed[4], FeedItem::System(msg) if msg.contains("5000")));
}

#[test]
pub(super) fn approval_keys_approve_deny_and_cancel() {
    let mut app = new_app();
    let req = AgentEvent::ApprovalRequired {
        id: "call_9".into(),
        name: "edit_file".into(),
        risk: RiskLevel::Write,
        preview: "edit_file: src/main.rs".into(),
    };

    app.handle_agent_event(req.clone());
    assert_eq!(
        app.handle_key(key(KeyCode::Char('y'))),
        UiAction::Send(UserCommand::Approve {
            tool_use_id: "call_9".into(),
        })
    );
    assert!(app.pending_approval.is_none());

    app.handle_agent_event(req.clone());
    assert_eq!(
        app.handle_key(key(KeyCode::Char('N'))),
        UiAction::Send(UserCommand::Deny {
            tool_use_id: "call_9".into(),
            reason: Some("denied in TUI".into()),
        })
    );

    app.handle_agent_event(req);
    assert_eq!(
        app.handle_key(key(KeyCode::Esc)),
        UiAction::Send(UserCommand::Cancel)
    );
}

#[test]
pub(super) fn queueing_steering_and_auto_dispatch_when_idle() {
    let mut app = new_app();
    app.handle_agent_event(AgentEvent::StateChanged(AgentState::Streaming));

    // Enter while busy queues the prompt instead of dropping it.
    type_str(&mut app, "second task");
    assert_eq!(app.handle_key(key(KeyCode::Enter)), UiAction::None);
    assert_eq!(app.queue.len(), 1);

    // Alt+S while busy dispatches a live Steer command.
    type_str(&mut app, "use zero alloc");
    assert_eq!(
        app.handle_key(alt(KeyCode::Char('s'))),
        UiAction::Send(UserCommand::Steer("use zero alloc".into()))
    );
    assert_eq!(app.pending_steers, 1);

    // Alt+Up pops queued item back into composer for editing, then re-queue it.
    app.handle_key(alt(KeyCode::Up));
    assert_eq!(app.input, "second task");
    assert!(app.queue.is_empty());
    app.handle_key(key(KeyCode::Enter));
    assert_eq!(app.queue.len(), 1);

    // When engine returns to Idle, pop_next_queued dispatches the queued prompt.
    app.handle_agent_event(AgentEvent::Done(RunSummary {
        final_text: "ok".into(),
        metrics: RunMetrics {
            stop_reason: "end_turn".into(),
            ..RunMetrics::default()
        },
    }));
    assert_eq!(
        app.pop_next_queued(),
        Some(UserCommand::Prompt("second task".into()))
    );
    assert!(app.queue.is_empty());
}
