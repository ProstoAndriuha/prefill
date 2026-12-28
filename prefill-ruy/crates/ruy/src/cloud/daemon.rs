use std::path::PathBuf;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use futures_util::StreamExt;
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::sync::mpsc;
use tokio::time::{Instant, interval};
use tokio_tungstenite::WebSocketStream;

use crate::cli::CliArgs;
use crate::cloud::protocol::{RunnerToServer, ServerToRunner, WireAgentEvent};
use crate::cloud::ws::{connect_ws, recv_frame, send_frame};
use crate::cloud::{git_ops, ports};
use crate::config::{Config, SecretString};
use crate::config_store::load_env_map;
use crate::engine::permissions::PermissionMode;
use crate::engine::prompt::build_system_prompt;
use crate::engine::state::{AgentEvent, UserCommand};
use crate::engine::{AgentEngine, EngineConfig};
use crate::error::RuyError;
use crate::instructions::load_project_instructions;
use crate::pricing::context_limit_for;
use crate::provider::Provider;
use crate::skills::SkillRegistry;
use crate::tools::ToolRunner;
use crate::tools::sandbox::WorkspaceRoot;
use crate::tools::web::WebSearchConfig;

const HEARTBEAT_SECS: u64 = 25;

#[derive(Debug, Clone)]
pub struct DaemonOptions {
    pub connect_url: String,
    pub runner_token: String,
    pub thread_id: String,
    pub workspace: PathBuf,
}

impl DaemonOptions {
    pub fn from_args(args: &CliArgs) -> Result<Self, RuyError> {
        let connect_url = args
            .connect_url
            .clone()
            .or_else(|| std::env::var("RUY_CONNECT_URL").ok())
            .filter(|v| !v.trim().is_empty())
            .ok_or_else(|| {
                RuyError::InvalidArg("daemon requires --connect <WS_URL> or RUY_CONNECT_URL".into())
            })?;
        let runner_token = args
            .runner_token
            .clone()
            .or_else(|| std::env::var("RUY_RUNNER_TOKEN").ok())
            .unwrap_or_default();
        let thread_id = args
            .thread_id
            .clone()
            .or_else(|| std::env::var("RUY_THREAD_ID").ok())
            .filter(|v| !v.trim().is_empty())
            .ok_or_else(|| {
                RuyError::InvalidArg("daemon requires --thread-id <ID> or RUY_THREAD_ID".into())
            })?;
        let workspace = match args
            .workspace
            .clone()
            .or_else(|| std::env::var("RUY_WORKSPACE").ok())
        {
            Some(dir) => PathBuf::from(dir),
            None => std::env::current_dir()
                .map_err(|e| RuyError::Config(format!("failed to read cwd: {e}")))?,
        };
        Ok(Self {
            connect_url,
            runner_token,
            thread_id,
            workspace,
        })
    }
}

pub async fn run(args: &CliArgs) -> Result<u8, RuyError> {
    let opts = DaemonOptions::from_args(args)?;
    let config = match Config::load(args) {
        Ok(cfg) => Some(cfg),
        Err(RuyError::MissingApiKey { .. }) => None,
        Err(err) => return Err(err),
    };
    run_session(args, config, opts).await?;
    Ok(0)
}

pub async fn run_session(
    args: &CliArgs,
    config: Option<Config>,
    opts: DaemonOptions,
) -> Result<(), RuyError> {
    let stream = connect_ws(&opts.connect_url, &opts.runner_token).await?;
    run_session_with_stream(args, config, opts, stream).await
}

pub async fn run_session_with_stream<T>(
    args: &CliArgs,
    mut config: Option<Config>,
    opts: DaemonOptions,
    stream: WebSocketStream<T>,
) -> Result<(), RuyError>
where
    T: AsyncRead + AsyncWrite + Unpin,
{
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

#[cfg(test)]
mod tests {
    use futures_util::SinkExt;
    use serde_json::json;
    use std::fs;
    use tempfile::TempDir;
    use tokio::io::duplex;
    use tokio_tungstenite::tungstenite::Message;
    use tokio_tungstenite::{accept_async, client_async};

    use super::*;
    use crate::cloud::protocol::WireUserCommand;

    #[tokio::test]
    async fn daemon_handshakes_handles_git_rpc_and_commands() {
        let dir = TempDir::new().unwrap();
        let p = dir.path();
        tokio::process::Command::new("git")
            .args(["init", "-b", "main"])
            .current_dir(p)
            .output()
            .await
            .unwrap();
        fs::write(p.join("README.md"), "hi\n").unwrap();

        let (client_io, server_io) = duplex(64 * 1024);

        let server = tokio::spawn(async move {
            let mut ws = accept_async(server_io).await.unwrap();

            let hello_raw = ws.next().await.unwrap().unwrap().into_text().unwrap();
            let hello: RunnerToServer = serde_json::from_str(&hello_raw).unwrap();
            assert!(
                matches!(hello, RunnerToServer::Hello { ref thread_id, .. } if thread_id == "t-42")
            );

            let rpc = ServerToRunner::RpcRequest {
                req_id: "r1".into(),
                method: "git.status".into(),
                params: json!({}),
            };
            ws.send(Message::Text(serde_json::to_string(&rpc).unwrap().into()))
                .await
                .unwrap();

            let resp_raw = ws.next().await.unwrap().unwrap().into_text().unwrap();
            let resp: RunnerToServer = serde_json::from_str(&resp_raw).unwrap();
            match resp {
                RunnerToServer::RpcResponse {
                    req_id, ok, data, ..
                } => {
                    assert_eq!(req_id, "r1");
                    assert!(ok);
                    assert_eq!(data.unwrap()["dirty"], json!(true));
                }
                other => panic!("expected RpcResponse, got {other:?}"),
            }

            let cmd = ServerToRunner::Cmd {
                thread_id: "t-42".into(),
                cmd: WireUserCommand::SetReasoning {
                    effort: "high".into(),
                },
            };
            ws.send(Message::Text(serde_json::to_string(&cmd).unwrap().into()))
                .await
                .unwrap();
            ws.close(None).await.unwrap();
        });

        let (client_ws, _) = client_async("ws://localhost/ws", client_io).await.unwrap();
        let opts = DaemonOptions {
            connect_url: "ws://localhost/ws".into(),
            runner_token: "test-token".into(),
            thread_id: "t-42".into(),
            workspace: p.to_path_buf(),
        };
        let args = CliArgs {
            no_instructions: true,
            ..CliArgs::default()
        };
        run_session_with_stream(&args, None, opts, client_ws)
            .await
            .unwrap();
        server.await.unwrap();
    }
}
