use super::*;

pub async fn run_session_with_stream<T>(
    args: &CliArgs,
    mut config: Option<Config>,
    opts: DaemonOptions,
    stream: WebSocketStream<T>,
) -> Result<(), RuyError>
where
    T: AsyncRead + AsyncWrite + Unpin,
{
    #[cfg(target_os = "linux")]
    {
        // Restrict same-user inspection of the daemon's environment and memory.
        if unsafe { libc::prctl(libc::PR_SET_DUMPABLE, 0, 0, 0, 0) } != 0 {
            return Err(RuyError::Config("cannot protect daemon credentials".into()));
        }
    }
    let ws_root = WorkspaceRoot::new(&opts.workspace).map_err(RuyError::Config)?;
    let web_cfg = WebSearchConfig::from_env_map(&load_env_map());
    let sandbox_bash = args.sandbox || std::env::var("RUY_SANDBOX").as_deref() == Ok("1");
    let tools = ToolRunner::new(ws_root)
        .with_web_search(web_cfg)
        .with_sandbox_bash(sandbox_bash);
    let provider = match &config {
        Some(cfg) => Some(Provider::from_config(cfg)?),
        None => None,
    };
    let permission_mode = match &args.permission_mode {
        Some(raw) => PermissionMode::parse(raw)?,
        None => PermissionMode::AutoApprove,
    };
    let context_limit = config
        .as_ref()
        .map(|c| context_limit_for(&c.model))
        .unwrap_or(EngineConfig::default().context_limit_tokens);
    let engine_config = EngineConfig {
        max_turns: u32::try_from(args.max_turns).unwrap_or(u32::MAX),
        reasoning: args.reasoning,
        permission_mode,
        context_limit_tokens: context_limit,
        ..EngineConfig::default()
    };
    let mut engine =
        AgentEngine::with_optional_provider(provider, tools, &opts.workspace, engine_config);
    if !args.no_instructions {
        let inst = load_project_instructions(&opts.workspace);
        let skills = SkillRegistry::discover(&opts.workspace);
        engine = engine.with_system_prompt(build_system_prompt(
            &opts.workspace,
            Some(&inst),
            Some(&skills),
        ));
    }

    let (cmd_tx, cmd_rx) = mpsc::channel::<UserCommand>(32);
    let (event_tx, mut event_rx) = mpsc::channel::<AgentEvent>(128);
    let engine_handle = tokio::spawn(async move {
        engine.run_loop(cmd_rx, event_tx).await;
    });

    let (mut ws_sink, mut ws_stream) = stream.split();
    send_frame(
        &mut ws_sink,
        &RunnerToServer::Hello {
            thread_id: opts.thread_id.clone(),
            ruy_version: env!("CARGO_PKG_VERSION").to_string(),
            os_arch: format!("{}/{}", std::env::consts::OS, std::env::consts::ARCH),
            cwd: opts.workspace.display().to_string(),
        },
    )
    .await?;

    let mut git_token: Option<String> = None;
    let mut heartbeat = interval(Duration::from_secs(HEARTBEAT_SECS));
    heartbeat.reset_at(Instant::now() + Duration::from_secs(HEARTBEAT_SECS));

    loop {
        tokio::select! {
            maybe_ev = event_rx.recv() => {
                let Some(ev) = maybe_ev else { break; };
                let frame = RunnerToServer::Event {
                    thread_id: opts.thread_id.clone(),
                    event: WireAgentEvent::from(ev),
                };
                if send_frame(&mut ws_sink, &frame).await.is_err() {
                    break;
                }
            }
            incoming = recv_frame(&mut ws_stream) => {
                match incoming {
                    Ok(Some(ServerToRunner::Cmd { cmd, .. })) => {
                        match UserCommand::try_from(cmd) {
                            Ok(user_cmd) => {
                                if cmd_tx.send(user_cmd).await.is_err() {
                                    break;
                                }
                            }
                            Err(err) => {
                                let _ = send_frame(&mut ws_sink, &RunnerToServer::Event {
                                    thread_id: opts.thread_id.clone(),
                                    event: WireAgentEvent::Error { message: err.to_string() },
                                }).await;
                            }
                        }
                    }
                    Ok(Some(ServerToRunner::TokenRefresh { llm_jwt, git_token: new_git })) => {
                        if let Some(gt) = new_git {
                            git_token = Some(gt);
                        }
                        if let (Some(jwt), Some(cfg)) = (llm_jwt, config.as_mut()) {
                            cfg.api_key = SecretString::new(jwt);
                            let _ = cmd_tx.send(UserCommand::SetConfig(Box::new(cfg.clone()))).await;
                        }
                    }
                    Ok(Some(ServerToRunner::RpcRequest { req_id, method, params })) => {
                        let rpc_result = if method == "ports.list" {
                            ports::list_listening_ports().await
                        } else if method == "workspace.files" {
                            super::super::files::handle(&opts.workspace, &params).await
                        } else if method.starts_with("terminal.") {
                            super::super::terminal::handle(&opts.workspace, &method, &params).await
                        } else if method == "preview.scripts" {
                            super::super::preview::scripts(&opts.workspace).await
                        } else {
                            git_ops::handle_rpc(
                                &opts.workspace,
                                &method,
                                params,
                                git_token.as_deref(),
                            )
                            .await
                        };
                        let resp = match rpc_result {
                            Ok(data) => RunnerToServer::RpcResponse {
                                req_id,
                                ok: true,
                                data: Some(data),
                                error: None,
                            },
                            Err(error) => RunnerToServer::RpcResponse {
                                req_id,
                                ok: false,
                                data: None,
                                error: Some(error),
                            },
                        };
                        if send_frame(&mut ws_sink, &resp).await.is_err() {
                            break;
                        }
                    }
                    Ok(None) | Err(_) => break,
                }
            }
            _ = heartbeat.tick() => {
                super::super::terminal::reap();
                let ts = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                if send_frame(&mut ws_sink, &RunnerToServer::Heartbeat { ts }).await.is_err() {
                    break;
                }
            }
        }
    }

    drop(cmd_tx);
    let _ = engine_handle.await;
    Ok(())
}
