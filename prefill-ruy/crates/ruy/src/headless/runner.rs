use super::*;

pub(super) const EXIT_SIGINT: u8 = 130;

#[cfg(unix)]
pub(super) const EXIT_SIGTERM: u8 = 143;

/// Aggregated run metrics serialized in `--json` headless output.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HeadlessMetrics {
    pub turns: u32,
    pub total_usage: TokenUsage,
    pub cache_hit_ratio: f64,
    pub tool_calls: u32,
    pub tool_errors: u32,
    pub tool_error_rate: f64,
    pub ttft_ms: Option<u64>,
    pub duration_ms: u64,
    pub compactions: u32,
    pub stop_reason: String,
    pub estimated_cost_usd: f64,
}

/// Single JSON object emitted to stdout when running with `--json`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HeadlessOutput {
    pub version: String,
    pub provider: String,
    pub model: String,
    pub final_text: String,
    pub metrics: HeadlessMetrics,
}

impl HeadlessOutput {
    pub fn from_summary(provider: &str, model: &str, summary: RunSummary) -> Self {
        let cache_hit_ratio = summary.metrics.cache_hit_ratio();
        let tool_error_rate = summary.metrics.tool_error_rate();
        Self {
            version: env!("CARGO_PKG_VERSION").to_string(),
            provider: provider.to_string(),
            model: model.to_string(),
            final_text: summary.final_text,
            metrics: HeadlessMetrics {
                turns: summary.metrics.turns,
                total_usage: summary.metrics.total_usage,
                cache_hit_ratio,
                tool_calls: summary.metrics.tool_calls,
                tool_errors: summary.metrics.tool_errors,
                tool_error_rate,
                ttft_ms: summary.metrics.ttft_ms,
                duration_ms: summary.metrics.duration_ms,
                compactions: summary.metrics.compactions,
                stop_reason: summary.metrics.stop_reason,
                estimated_cost_usd: estimate_cost_usd(model, summary.metrics.total_usage),
            },
        }
    }
}

/// Runs a single prompt headlessly, spinning up Tokio only on this path.
pub fn run_headless(args: &CliArgs, config: &Config, prompt: &str) -> Result<u8, RuyError> {
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .map_err(|err| RuyError::Config(format!("failed to start async runtime: {err}")))?;

    runtime.block_on(async {
        let cwd = std::env::current_dir()
            .map_err(|err| RuyError::Config(format!("failed to read current directory: {err}")))?;
        let ws = WorkspaceRoot::new(&cwd).map_err(RuyError::Config)?;
        let web_cfg = WebSearchConfig::from_env_map(&load_env_map());
        let sandbox_bash = args.sandbox || std::env::var("RUY_SANDBOX").as_deref() == Ok("1");
        let tools = ToolRunner::new(ws)
            .with_web_search(web_cfg)
            .with_sandbox_bash(sandbox_bash);
        let provider = Provider::from_config(config)?;
        let permission_mode = match &args.permission_mode {
            Some(raw) => PermissionMode::parse(raw)?,
            None => PermissionMode::AutoApprove,
        };
        let engine_config = EngineConfig {
            max_turns: u32::try_from(args.max_turns).unwrap_or(u32::MAX),
            reasoning: args.reasoning,
            permission_mode,
            context_limit_tokens: context_limit_for(&config.model),
            ..EngineConfig::default()
        };
        let mut engine = AgentEngine::new(provider, tools, &cwd, engine_config);
        if !args.no_instructions {
            let inst = load_project_instructions(&cwd);
            let skills = SkillRegistry::discover(&cwd);
            engine =
                engine.with_system_prompt(build_system_prompt(&cwd, Some(&inst), Some(&skills)));
        }

        let resume_path = if let Some(target) = &args.resume {
            Some(resolve_resume_path(target).map_err(RuyError::Config)?)
        } else if args.continue_session {
            latest_session_path()
        } else {
            None
        };
        if let Some(ref path) = resume_path {
            let prior = SessionStore::load_messages(path).map_err(RuyError::Config)?;
            let store = SessionStore::open(path).map_err(RuyError::Config)?;
            engine = engine.with_initial_messages(prior).with_session(store);
        } else if let Some(session_path) = &args.session {
            let store = SessionStore::open(session_path).map_err(RuyError::Config)?;
            store
                .append(&SessionRecord::Header {
                    version: 2,
                    model: config.model.clone(),
                    workspace: cwd.display().to_string(),
                })
                .map_err(RuyError::Config)?;
            engine = engine.with_session(store);
        }

        let mut blocks = vec![ContentBlock::Text {
            text: prompt.to_string(),
        }];
        for img_path in &args.images {
            blocks
                .push(load_image_block(std::path::Path::new(img_path)).map_err(RuyError::Config)?);
        }

        let (cmd_tx, mut cmd_rx) = mpsc::channel::<UserCommand>(8);
        let signal_exit = Arc::new(AtomicU8::new(0));
        let signal_task = spawn_signal_watcher(cmd_tx, Arc::clone(&signal_exit));
        let opts = HeadlessRunOptions {
            #[cfg(test)]
            prompt,
            provider_name: &config.provider_name,
            model: &config.model,
            json_mode: args.json,
        };
        let (mut stdout, mut stderr) = (io::stdout().lock(), io::stderr().lock());
        let result = execute_blocks_with_engine(
            &mut engine,
            blocks,
            &opts,
            Some(&mut cmd_rx),
            &mut stdout,
            &mut stderr,
        )
        .await;
        signal_task.abort();
        let _ = signal_task.await;
        result?;
        Ok(signal_exit.load(Ordering::SeqCst))
    })
}

pub(super) fn spawn_signal_watcher(
    cmd_tx: mpsc::Sender<UserCommand>,
    signal_exit: Arc<AtomicU8>,
) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let code = wait_for_termination_signal().await;
        let _ = signal_exit.compare_exchange(0, code, Ordering::SeqCst, Ordering::SeqCst);
        let _ = cmd_tx.send(UserCommand::Cancel).await;
    })
}

#[cfg(unix)]
pub(super) async fn wait_for_termination_signal() -> u8 {
    use tokio::signal::unix::{SignalKind, signal};

    let mut term = signal(SignalKind::terminate()).ok();
    tokio::select! {
        _ = tokio::signal::ctrl_c() => EXIT_SIGINT,
        _ = async {
            if let Some(sig) = term.as_mut() {
                sig.recv().await;
            } else {
                std::future::pending::<()>().await;
            }
        } => EXIT_SIGTERM,
    }
}

#[cfg(not(unix))]
pub(super) async fn wait_for_termination_signal() -> u8 {
    let _ = tokio::signal::ctrl_c().await;
    EXIT_SIGINT
}
