use super::*;

/// Parameters for a single headless engine execution.
pub struct HeadlessRunOptions<'a> {
    #[cfg(test)]
    pub prompt: &'a str,
    pub provider_name: &'a str,
    pub model: &'a str,
    pub json_mode: bool,
}

/// Runs `engine` to completion (or cancel) and formats either plain or `--json` output.
#[cfg(test)]
pub async fn execute_with_engine(
    engine: &mut AgentEngine,
    opts: &HeadlessRunOptions<'_>,
    cmd_rx: Option<&mut mpsc::Receiver<UserCommand>>,
    stdout: &mut impl Write,
    stderr: &mut impl Write,
) -> Result<HeadlessOutput, RuyError> {
    execute_blocks_with_engine(
        engine,
        vec![ContentBlock::Text {
            text: opts.prompt.to_string(),
        }],
        opts,
        cmd_rx,
        stdout,
        stderr,
    )
    .await
}

pub(super) async fn execute_blocks_with_engine(
    engine: &mut AgentEngine,
    blocks: Vec<ContentBlock>,
    opts: &HeadlessRunOptions<'_>,
    cmd_rx: Option<&mut mpsc::Receiver<UserCommand>>,
    stdout: &mut impl Write,
    stderr: &mut impl Write,
) -> Result<HeadlessOutput, RuyError> {
    let (event_tx, mut event_rx) = mpsc::channel::<AgentEvent>(128);
    let run_fut = async {
        let res = engine
            .run_blocks_with_commands(blocks, cmd_rx, &event_tx)
            .await;
        drop(event_tx);
        res
    };
    let consume_fut = consume_events(&mut event_rx, opts.json_mode, stdout, stderr);
    let (run_res, plain_state) = tokio::join!(run_fut, consume_fut);

    let summary = run_res?;
    let output = HeadlessOutput::from_summary(opts.provider_name, opts.model, summary);

    if opts.json_mode {
        let encoded = serde_json::to_string(&output)
            .map_err(|err| RuyError::Config(format!("failed to serialize JSON output: {err}")))?;
        let _ = writeln!(stdout, "{encoded}");
        let _ = stdout.flush();
    } else {
        if plain_state.saw_text && !plain_state.ended_with_newline {
            let _ = writeln!(stdout);
            let _ = stdout.flush();
        }
        let m = &output.metrics;
        let _ = writeln!(
            stderr,
            "[ruy] turns={} tokens={} cache={:.1}% tools={}/{} stop={}",
            m.turns,
            m.total_usage.total(),
            m.cache_hit_ratio * 100.0,
            m.tool_calls,
            m.tool_errors,
            m.stop_reason,
        );
        let _ = stderr.flush();
    }

    Ok(output)
}

#[derive(Default)]
pub(super) struct PlainStreamState {
    pub(super) saw_text: bool,
    pub(super) ended_with_newline: bool,
}

pub(super) async fn consume_events(
    event_rx: &mut mpsc::Receiver<AgentEvent>,
    json_mode: bool,
    stdout: &mut impl Write,
    stderr: &mut impl Write,
) -> PlainStreamState {
    let mut state = PlainStreamState::default();
    let mut tool_names: HashMap<String, String> = HashMap::new();

    while let Some(ev) = event_rx.recv().await {
        if json_mode {
            continue;
        }
        match ev {
            AgentEvent::TextDelta(delta) => {
                if !delta.is_empty() {
                    state.saw_text = true;
                    state.ended_with_newline = delta.ends_with('\n');
                    let _ = stdout.write_all(delta.as_bytes());
                    let _ = stdout.flush();
                }
            }
            AgentEvent::ToolStart { id, name } => {
                tool_names.insert(id, name);
            }
            AgentEvent::ToolFinished(out) => {
                let name = tool_names
                    .remove(&out.tool_use_id)
                    .unwrap_or(out.tool_use_id);
                if out.is_error {
                    let _ = writeln!(stderr, "[tool] {name} (error)");
                } else {
                    let _ = writeln!(stderr, "[tool] {name}");
                }
                let _ = stderr.flush();
            }
            AgentEvent::Error(msg) => {
                let _ = writeln!(stderr, "[error] {msg}");
                let _ = stderr.flush();
            }
            _ => {}
        }
    }

    state
}
