use std::{future::Future, pin::Pin, sync::Arc, time::Duration};

use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::{
    accounts::{db_error, session_user},
    util::ApiError,
    vault::TokenClaims,
    AppState,
};

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

#[derive(Debug, Clone, Serialize)]
pub struct SandboxCreateSpec {
    pub name: String,
    pub template: String,
    pub vcpu: u8,
    pub memory_mb: u32,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct SandboxInfo {
    pub id: String,
    pub status: String,
    pub preview_url: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ExecOutput {
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
}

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

/// Agent37 (`api.agent37.com/v1`) implementation of `SandboxProvider`.
#[derive(Clone)]
pub struct Agent37Provider {
    http: reqwest::Client,
    base_url: String,
    api_key: String,
}

impl Agent37Provider {
    pub fn new(http: reqwest::Client, base_url: String, api_key: String) -> Self {
        Self {
            http,
            base_url: base_url.trim_end_matches('/').to_string(),
            api_key,
        }
    }
}

impl SandboxProvider for Agent37Provider {
    fn create(&self, spec: SandboxCreateSpec) -> BoxFuture<'_, anyhow::Result<SandboxInfo>> {
        let http = self.http.clone();
        let url = format!("{}/instances", self.base_url);
        let key = self.api_key.clone();
        Box::pin(async move {
            let memory_gb = (spec.memory_mb / 1024).max(1);
            let resp = http
                .post(&url)
                .bearer_auth(&key)
                .json(&json!({
                    "template": spec.template,
                    "resources": {
                        "cpu": spec.vcpu,
                        "memory": memory_gb,
                        "disk": 10,
                    },
                    "auto_sleep": true,
                    "idle_timeout_seconds": 300,
                }))
                .send()
                .await?;
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            if !status.is_success() {
                anyhow::bail!("agent37 create HTTP {status}: {text}");
            }
            let val: Value = serde_json::from_str(&text)?;
            let id = val
                .get("id")
                .and_then(Value::as_str)
                .ok_or_else(|| anyhow::anyhow!("agent37 response missing instance id"))?
                .to_string();
            Ok(SandboxInfo {
                id,
                status: val
                    .get("status")
                    .and_then(Value::as_str)
                    .unwrap_or("running")
                    .to_string(),
                preview_url: val
                    .get("url")
                    .or_else(|| val.get("preview_url"))
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
            })
        })
    }

    fn start(&self, sandbox_id: &str) -> BoxFuture<'_, anyhow::Result<SandboxInfo>> {
        let http = self.http.clone();
        let id = sandbox_id.to_string();
        let url = format!("{}/instances/{id}/start", self.base_url);
        let key = self.api_key.clone();
        Box::pin(async move {
            let resp = http
                .post(&url)
                .bearer_auth(&key)
                .send()
                .await?
                .error_for_status()?;
            let val: Value = resp.json().await.unwrap_or_else(|_| json!({}));
            Ok(SandboxInfo {
                id,
                status: val
                    .get("status")
                    .and_then(Value::as_str)
                    .unwrap_or("running")
                    .to_string(),
                preview_url: val
                    .get("preview_url")
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned),
            })
        })
    }

    fn stop(&self, sandbox_id: &str) -> BoxFuture<'_, anyhow::Result<()>> {
        let http = self.http.clone();
        let url = format!("{}/instances/{sandbox_id}/stop", self.base_url);
        let key = self.api_key.clone();
        Box::pin(async move {
            http.post(&url)
                .bearer_auth(&key)
                .send()
                .await?
                .error_for_status()?;
            Ok(())
        })
    }

    fn destroy(&self, sandbox_id: &str) -> BoxFuture<'_, anyhow::Result<()>> {
        let http = self.http.clone();
        let url = format!("{}/instances/{sandbox_id}", self.base_url);
        let key = self.api_key.clone();
        Box::pin(async move {
            http.delete(&url)
                .bearer_auth(&key)
                .send()
                .await?
                .error_for_status()?;
            Ok(())
        })
    }

    fn exec(
        &self,
        sandbox_id: &str,
        command: &str,
        env: Vec<(String, String)>,
    ) -> BoxFuture<'_, anyhow::Result<ExecOutput>> {
        let http = self.http.clone();
        let url = format!("https://sandbox.agent37.app/v1/instances/{sandbox_id}/exec");
        let key = self.api_key.clone();
        let full_cmd = if env.is_empty() {
            command.to_string()
        } else {
            let exports = env
                .into_iter()
                .map(|(k, v)| format!("export {k}='{}'", v.replace('\'', "'\\''")))
                .collect::<Vec<_>>()
                .join("; ");
            format!("{exports}; {command}")
        };
        Box::pin(async move {
            let resp = http
                .post(&url)
                .header("X-Agent37-Key", &key)
                .json(&json!({ "command": full_cmd }))
                .send()
                .await?;
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            if !status.is_success() {
                anyhow::bail!("agent37 exec HTTP {status}: {text}");
            }
            let val: Value = serde_json::from_str(&text).unwrap_or_else(|_| json!({}));
            Ok(ExecOutput {
                exit_code: val.get("exit_code").and_then(Value::as_i64).unwrap_or(0) as i32,
                stdout: val
                    .get("stdout")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                stderr: val
                    .get("stderr")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
            })
        })
    }

    fn signed_url(
        &self,
        sandbox_id: &str,
        port: u16,
    ) -> BoxFuture<'_, anyhow::Result<Option<String>>> {
        let http = self.http.clone();
        let url = format!("{}/instances/{sandbox_id}/signed-url", self.base_url);
        let key = self.api_key.clone();
        Box::pin(async move {
            let resp = http
                .post(&url)
                .bearer_auth(&key)
                .json(&json!({ "port": port, "ttl_seconds": 300 }))
                .send()
                .await?;
            if !resp.status().is_success() {
                return Ok(None);
            }
            let val: Value = resp.json().await.unwrap_or_else(|_| json!({}));
            Ok(val.get("url").and_then(Value::as_str).map(ToOwned::to_owned))
        })
    }
}

fn shell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

/// Builds the bootstrap + detached launch command for an Agent37 sandbox:
/// 1) Auto-installs `ruy` from `public_origin/api/bin/ruy` if missing.
/// 2) Clones the repo into `/workspace` if `repo_full_name` is set and `/workspace/.git` is absent.
/// 3) Runs optional `setup_script` and starts `ruy daemon` in the background.
#[allow(clippy::too_many_arguments)]
pub fn daemon_launch_command(
    public_origin: &str,
    public_ws_url: &str,
    llm_base_url: &str,
    thread_id: Uuid,
    provider: &str,
    model: &str,
    reasoning: &str,
    permission_mode: &str,
    repo_full_name: Option<&str>,
    base_branch: &str,
    branch_name: Option<&str>,
    setup_script: Option<&str>,
) -> String {
    let mut parts = vec![
        format!(
            "mkdir -p \"$HOME/.local/bin\" \"$HOME/workspace\" && if [ ! -x \"$HOME/.local/bin/ruy\" ]; then curl -fsSL '{public_origin}/api/bin/ruy' -o \"$HOME/.local/bin/ruy\" && chmod +x \"$HOME/.local/bin/ruy\"; fi"
        ),
    ];
    if let Some(repo) = repo_full_name.filter(|r| !r.trim().is_empty()) {
        let target_branch = branch_name.unwrap_or("ruy/work");
        parts.push(format!(
            "if [ ! -d \"$HOME/workspace/.git\" ]; then if [ -n \"$GIT_CLONE_AUTH\" ]; then git -c \"http.extraheader=AUTHORIZATION: basic $GIT_CLONE_AUTH\" clone --branch '{base_branch}' --single-branch 'https://github.com/{repo}.git' \"$HOME/workspace\"; else git clone --branch '{base_branch}' --single-branch 'https://github.com/{repo}.git' \"$HOME/workspace\"; fi && cd \"$HOME/workspace\" && git checkout -B '{target_branch}'; fi"
        ));
    }
    if let Some(script) = setup_script.filter(|s| !s.trim().is_empty()) {
        parts.push(format!("(cd \"$HOME/workspace\" && {script})"));
    }
    let cli_mode = match permission_mode {
        "auto_approve" | "auto" => "auto",
        "auto_edit" | "build" => "build",
        "interactive" | "ask" => "ask",
        "plan" => "plan",
        _ => "auto",
    };
    let cli_provider = if provider == "anthropic" {
        "anthropic"
    } else {
        "openai"
    };
    parts.push(format!(
        "(pkill -f '[r]uy daemon' >/dev/null 2>&1 || true) && nohup \"$HOME/.local/bin/ruy\" daemon --connect '{public_ws_url}' --thread-id '{thread_id}' --workspace \"$HOME/workspace\" --provider '{cli_provider}' --model {quoted_model} --base-url '{llm_base_url}' --reasoning {quoted_reasoning} --mode '{cli_mode}' >/tmp/ruy-daemon.log 2>&1 &",
        quoted_model = shell_quote(model),
        // Older Ruy binaries accept only off/low/medium/high. Advanced effort
        // is applied by the Code proxy using the persisted thread selection.
        quoted_reasoning = shell_quote(if matches!(reasoning, "xhigh" | "max") { "off" } else { reasoning }),
    ));
    parts.join(" && ")
}

/// Wakes a sleeping Agent37 sandbox and relaunches `ruy daemon` (`POST /code/api/threads/{id}/wake`).
pub async fn wake_thread(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(thread_id): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let Some(provider) = state.sandbox.clone() else {
        return Err(ApiError(StatusCode::SERVICE_UNAVAILABLE, "sandbox_unconfigured"));
    };

    #[derive(sqlx::FromRow)]
    struct WakeRow {
        sandbox_id: Option<String>,
        base_branch: String,
        branch_name: Option<String>,
        provider: String,
        model: String,
        reasoning_effort: String,
        permission_mode: String,
        repo_full_name: Option<String>,
        setup_script: Option<String>,
    }
    let row = sqlx::query_as::<_, WakeRow>(
        "SELECT t.sandbox_id, t.base_branch, t.branch_name, t.provider, t.model,
                t.reasoning_effort, t.permission_mode, r.full_name AS repo_full_name,
                r.setup_script
         FROM threads t
         LEFT JOIN repos r ON r.id = t.repo_id
         WHERE t.id = $1 AND t.user_id = $2",
    )
    .bind(thread_id)
    .bind(user.id)
    .fetch_optional(&state.db)
    .await
    .map_err(db_error)?
    .ok_or(ApiError::NOT_FOUND)?;

    let (sandbox_id, preview_url) = match row.sandbox_id {
        Some(existing) => {
            let info = provider.start(&existing).await.map_err(|e| {
                tracing::error!(error = %e, sandbox_id = %existing, "agent37 start failed");
                ApiError(StatusCode::BAD_GATEWAY, "sandbox_start_failed")
            })?;
            (existing, info.preview_url)
        }
        None => {
            let info = provider
                .create(SandboxCreateSpec {
                    name: format!("prefill-{}", &thread_id.simple().to_string()[..8]),
                    template: state.default_sandbox_template.clone(),
                    vcpu: 2,
                    memory_mb: 4096,
                })
                .await
                .map_err(|e| {
                    tracing::error!(error = %e, "agent37 create failed");
                    ApiError(StatusCode::BAD_GATEWAY, "sandbox_create_failed")
                })?;
            sqlx::query(
                "UPDATE threads
                 SET sandbox_id = $1, sandbox_provider = 'agent37', preview_url = COALESCE($2, preview_url)
                 WHERE id = $3",
            )
            .bind(&info.id)
            .bind(&info.preview_url)
            .bind(thread_id)
            .execute(&state.db)
            .await
            .map_err(db_error)?;
            (info.id, info.preview_url)
        }
    };
    if let Some(ref purl) = preview_url {
        let _ = sqlx::query("UPDATE threads SET preview_url = $1 WHERE id = $2")
            .bind(purl)
            .bind(thread_id)
            .execute(&state.db)
            .await;
    }

    let now = Utc::now().timestamp();
    let runner_jwt = state.tokens.mint(&TokenClaims {
        aud: "runner".into(),
        uid: user.id,
        tid: thread_id,
        exp: now + 7200,
    })?;
    let llm_jwt = state.tokens.mint(&TokenClaims {
        aud: "code-llm".into(),
        uid: user.id,
        tid: thread_id,
        exp: now + 900,
    })?;

    let ws_url = format!(
        "{}/api/ws/runner",
        state.public_origin.replace("https://", "wss://").replace("http://", "ws://")
    );
    let llm_url = format!("{}/llm/v1", state.public_origin);
    let cmd = daemon_launch_command(
        &state.public_origin,
        &ws_url,
        &llm_url,
        thread_id,
        &row.provider,
        &row.model,
        &row.reasoning_effort,
        &row.permission_mode,
        row.repo_full_name.as_deref(),
        &row.base_branch,
        row.branch_name.as_deref(),
        row.setup_script.as_deref(),
    );
    let mut exec_env = vec![
        ("RUY_RUNNER_TOKEN".into(), runner_jwt),
        ("OPENAI_API_KEY".into(), llm_jwt.clone()),
        ("ANTHROPIC_API_KEY".into(), llm_jwt),
    ];
    if let Some(gh_tok) = crate::providers::resolve_github_token(&state, user.id)
        .await
        .or_else(|| state.github_fallback_token.clone())
    {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let basic = STANDARD.encode(format!("x-access-token:{gh_tok}"));
        exec_env.push(("GIT_CLONE_AUTH".into(), basic));
    }
    let exec_out = provider
        .exec(&sandbox_id, &cmd, exec_env)
        .await
        .map_err(|e| {
            tracing::error!(error = %e, sandbox_id = %sandbox_id, "agent37 exec failed");
            ApiError(StatusCode::BAD_GATEWAY, "sandbox_exec_failed")
        })?;
    if exec_out.exit_code != 0 {
        tracing::error!(
            sandbox_id = %sandbox_id,
            exit_code = exec_out.exit_code,
            stdout = %exec_out.stdout,
            stderr = %exec_out.stderr,
            "sandbox bootstrap exited non-zero"
        );
        return Err(ApiError(StatusCode::BAD_GATEWAY, "sandbox_exec_failed"));
    }

    sqlx::query(
        "UPDATE threads SET sandbox_state = 'running', last_active_at = now(), updated_at = now()
         WHERE id = $1",
    )
    .bind(thread_id)
    .execute(&state.db)
    .await
    .map_err(db_error)?;

    Ok(Json(json!({ "sandbox_id": sandbox_id, "sandbox_state": "running" })))
}

/// Spawns the idle auto-sleep reaper that stops inactive Agent37 sandboxes to save compute cost.
pub fn spawn_idle_reaper(state: AppState, idle_sleep_secs: u64) {
    let Some(provider): Option<Arc<dyn SandboxProvider>> = state.sandbox.clone() else {
        return;
    };
    prefill_service_config::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(60));
        loop {
            tick.tick().await;
            let rows: Vec<(Uuid, Uuid, String)> = match sqlx::query_as(
                "SELECT id, user_id, sandbox_id FROM threads
                 WHERE sandbox_state = 'running'
                   AND agent_state = 'idle'
                   AND sandbox_id IS NOT NULL
                   AND last_active_at < now() - make_interval(secs => $1)
                 LIMIT 25",
            )
            .bind(idle_sleep_secs as f64)
            .fetch_all(&state.db)
            .await
            {
                Ok(r) => r,
                Err(e) => {
                    tracing::error!(error = %e, "idle reaper query failed");
                    continue;
                }
            };
            for (tid, uid, sid) in rows {
                match provider.stop(&sid).await {
                    Ok(()) => {
                        let _ = sqlx::query(
                            "UPDATE threads
                             SET sandbox_state = 'sleeping',
                                 sandbox_active_s = sandbox_active_s + $1,
                                 updated_at = now()
                             WHERE id = $2",
                        )
                        .bind(idle_sleep_secs as i64)
                        .bind(tid)
                        .execute(&state.db)
                        .await;
                        // Agent37 2vCPU/4GB ~$0.006/hr -> ~1.7 micros/sec
                        let cost_micros = ((idle_sleep_secs as i64) * 2).max(1);
                        let _ = sqlx::query(
                            "INSERT INTO credit_ledger (user_id, thread_id, entry_type, amount_micros, metadata)
                             VALUES ($1, $2, 'sandbox_usage', $3, $4)",
                        )
                        .bind(uid)
                        .bind(tid)
                        .bind(-cost_micros)
                        .bind(json!({ "sandbox_id": sid, "seconds": idle_sleep_secs }))
                        .execute(&state.db)
                        .await;
                        tracing::info!(thread_id = %tid, sandbox_id = %sid, "auto-slept idle sandbox");
                    }
                    Err(e) => {
                        tracing::warn!(error = %e, sandbox_id = %sid, "failed to stop idle sandbox");
                    }
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quotes_model_and_reasoning_as_single_shell_arguments() {
        let cmd = daemon_launch_command(
            "https://example.test/code", "wss://example.test", "https://example.test/llm",
            Uuid::nil(), "openai", "model'; echo unsafe", "low'bad", "auto",
            None, "main", None, None,
        );
        assert!(cmd.contains("--model 'model'\\''; echo unsafe'"));
        assert!(cmd.contains("--reasoning 'low'\\''bad'"));
    }

    #[test]
    fn advanced_efforts_use_compatible_runner_argument() {
        for effort in ["xhigh", "max"] {
            let cmd = daemon_launch_command(
                "https://example.test/code", "wss://example.test", "https://example.test/llm",
                Uuid::nil(), "opencode-go", "deepseek-v4.1-flash", effort, "auto",
                None, "main", None, None,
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
