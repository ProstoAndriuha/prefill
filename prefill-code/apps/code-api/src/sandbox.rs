use std::{future::Future, pin::Pin, sync::Arc, time::Duration};

use axum::{
    body::Bytes,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use chrono::Utc;
use futures_util::{stream, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::{accounts::db_error, util::ApiError, vault::TokenClaims, AppState};

/// Vendor-agnostic cloud sandbox boundary so Agent37 can be swapped or paired later.
pub trait SandboxProvider: Send + Sync {
    fn create(&self, spec: SandboxCreateSpec) -> BoxFuture<'_, anyhow::Result<SandboxInfo>>;
    fn start(&self, sandbox_id: &str) -> BoxFuture<'_, anyhow::Result<SandboxInfo>>;
    fn stop(&self, sandbox_id: &str) -> BoxFuture<'_, anyhow::Result<()>>;
    fn destroy(&self, sandbox_id: &str) -> BoxFuture<'_, anyhow::Result<()>>;
    fn exec(
        &self,
        sandbox_id: &str,
        command: &str,
        env: Vec<(String, String)>,
    ) -> BoxFuture<'_, anyhow::Result<ExecOutput>>;
    fn signed_url(
        &self,
        sandbox_id: &str,
        port: u16,
    ) -> BoxFuture<'_, anyhow::Result<Option<String>>>;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quotes_model_and_reasoning_as_single_shell_arguments() {
        let cmd = daemon_launch_command(
            "https://example.test/code",
            "wss://example.test",
            "https://example.test/llm",
            Uuid::nil(),
            "openai",
            "model'; echo unsafe",
            "low'bad",
            "auto",
            None,
            "main",
            None,
            None,
        );
        assert!(cmd.contains("--model 'model'\\''; echo unsafe'"));
        assert!(cmd.contains("--reasoning 'low'\\''bad'"));
    }

    #[test]
    fn advanced_efforts_use_compatible_runner_argument() {
        for effort in ["xhigh", "max"] {
            let cmd = daemon_launch_command(
                "https://example.test/code",
                "wss://example.test",
                "https://example.test/llm",
                Uuid::nil(),
                "opencode-go",
                "deepseek-v4.1-flash",
                effort,
                "auto",
                None,
                "main",
                None,
                None,
            );
            assert!(cmd.contains("--reasoning 'off'"));
            assert!(!cmd.contains(&format!("--reasoning '{effort}'")));
        }
    }

    #[test]
    fn builds_daemon_launch_command() {
        let tid = Uuid::nil();
        let cmd = daemon_launch_command(
            "https://prefill.here/code",
            "wss://prefill.here/code/api/ws/runner",
            "https://prefill.here/code/llm/v1",
            tid,
            "anthropic",
            "claude-sonnet-4-5",
            "low",
            "auto_approve",
            Some("sahil0x01/prefill"),
            "main",
            Some("ruy/demo"),
            Some("pnpm install"),
        );
        assert!(cmd.contains("/ruy\" daemon"));
        assert!(cmd.contains("/api/bin/ruy"));
        assert!(cmd.contains("github.com/sahil0x01/prefill.git"));
        assert!(cmd.contains("pnpm install"));
    }
}
mod provider;
pub use provider::*;
mod launch;
pub use launch::*;
mod wake;
pub use wake::*;
mod reaper;
pub use reaper::*;
