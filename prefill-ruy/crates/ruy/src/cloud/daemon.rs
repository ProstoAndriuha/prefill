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
mod configuration;
pub use configuration::*;
mod session;
pub use session::*;
