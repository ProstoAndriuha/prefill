use super::*;

#[tokio::test]
pub(super) async fn cancel_during_running_bash_tool_stops_promptly_and_pairs_tool_result() {
    use std::time::{Duration, Instant};

    let dir = tempdir().unwrap();
    let provider = Provider::Mock(MockProvider::new(vec![Ok(tool_turn(
        "b1",
        "bash",
        json!({ "command": "sleep 30" }),
    ))]));
    let runner = ToolRunner::new(WorkspaceRoot::new(dir.path()).unwrap());
    let mut engine = AgentEngine::new(provider, runner, dir.path(), EngineConfig::default());

    let (cmd_tx, mut cmd_rx) = mpsc::channel(8);
    let (ev_tx, mut ev_rx) = mpsc::channel(32);

    let canceller = tokio::spawn(async move {
        while let Some(ev) = ev_rx.recv().await {
            if matches!(ev, AgentEvent::StateChanged(AgentState::RunningTools)) {
                tokio::time::sleep(Duration::from_millis(50)).await;
                let _ = cmd_tx.send(UserCommand::Cancel).await;
                break;
            }
        }
    });

    let start = Instant::now();
    let summary = engine
        .run_prompt_with_commands("Sleep forever", Some(&mut cmd_rx), &ev_tx)
        .await
        .unwrap();
    let elapsed = start.elapsed();
    drop(ev_tx);
    canceller.await.unwrap();

    assert!(
        elapsed < Duration::from_secs(2),
        "expected prompt cancel during bash execution, took {elapsed:?}"
    );
    assert_eq!(summary.metrics.stop_reason, "cancelled");
    assert_eq!(summary.metrics.tool_calls, 1);
    assert_eq!(summary.metrics.tool_errors, 1);
    assert_eq!(engine.state(), AgentState::Idle);

    let tool_result = &engine.messages()[2];
    assert_eq!(tool_result.role, Role::User);
    assert!(matches!(
        &tool_result.content[0],
        ContentBlock::ToolResult {
            tool_use_id,
            content,
            is_error: true,
        } if tool_use_id == "b1" && content == "cancelled by user"
    ));
}

pub(super) fn has_nudge(messages: &[Message]) -> bool {
    messages.iter().flat_map(|m| &m.content).any(|b| {
        matches!(b, ContentBlock::ToolResult { content, .. } if content.contains("turns exploring without editing"))
    })
}

pub(super) async fn run_exploration_case(turns: usize, edit_first: bool) -> Vec<Message> {
    let dir = tempdir().unwrap();
    fs::write(dir.path().join("a.txt"), "x\n").unwrap();
    let script = (0..turns)
        .map(|i| {
            let (name, args) = if edit_first && i == 0 {
                (
                    "edit_file",
                    json!({ "path": "a.txt", "old_str": "x", "new_str": "y" }),
                )
            } else {
                ("list_dir", json!({}))
            };
            Ok(tool_turn(&format!("t{i}"), name, args))
        })
        .chain(std::iter::once(Ok(text_turn("done"))))
        .collect();
    let mut engine = AgentEngine::new(
        Provider::Mock(MockProvider::new(script)),
        ToolRunner::new(WorkspaceRoot::new(dir.path()).unwrap()),
        dir.path(),
        EngineConfig::default(),
    );
    let (tx, _) = mpsc::channel(16);
    engine.run_prompt("explore", &tx).await.unwrap();
    engine.messages().to_vec()
}

#[tokio::test]
pub(super) async fn exploration_nudge_fires_only_at_turn_12_without_edits() {
    assert!(!has_nudge(&run_exploration_case(11, false).await));
    assert!(!has_nudge(&run_exploration_case(12, true).await));
    let nudged = run_exploration_case(12, false).await;
    assert!(has_nudge(&nudged));
    assert!(matches!(
        nudged[nudged.len() - 2].content.last(),
        Some(ContentBlock::ToolResult { content, .. }) if content.contains("12 turns exploring without editing")
    ));
}
