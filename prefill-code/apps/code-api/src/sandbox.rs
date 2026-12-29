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
            let response = http.delete(&url).bearer_auth(&key).send().await?;
            // A previously completed deletion may have lost its response.
            if response.status() != reqwest::StatusCode::NOT_FOUND {
                response.error_for_status()?;
            }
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
            Ok(val
                .get("url")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned))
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
            "if [ ! -d \"$HOME/workspace/.git\" ]; then if [ -n \"$GIT_CLONE_AUTH\" ]; then git -c \"http.extraheader=AUTHORIZATION: basic $GIT_CLONE_AUTH\" clone --branch {quoted_base_branch} --single-branch 'https://github.com/{repo}.git' \"$HOME/workspace\"; else git clone --branch {quoted_base_branch} --single-branch 'https://github.com/{repo}.git' \"$HOME/workspace\"; fi && cd \"$HOME/workspace\" && git checkout -B {quoted_target_branch}; fi",
            quoted_base_branch = shell_quote(base_branch),
            quoted_target_branch = shell_quote(target_branch),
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
    body: Bytes,
) -> Result<Json<Value>, ApiError> {
    let user = state.accounts.session_fresh(&headers).await?;
    #[derive(Deserialize)]
    struct WakeOptions {
        weight: Option<i64>,
    }
    let options: WakeOptions = if body.is_empty() {
        WakeOptions { weight: None }
    } else {
        serde_json::from_slice(&body).map_err(|_| ApiError::BAD_REQUEST)?
    };

    let Some(provider) = state.sandbox.clone() else {
        return Err(ApiError(
            StatusCode::SERVICE_UNAVAILABLE,
            "sandbox_unconfigured",
        ));
    };

    #[derive(sqlx::FromRow)]
    struct WakeRow {
        sandbox_id: Option<String>,
        runner_mode: String,
        sandbox_state: String,
        compute_requested_weight: i64,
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
        "SELECT t.sandbox_id, t.runner_mode, t.sandbox_state, t.compute_requested_weight, t.base_branch, t.branch_name, t.provider, t.model,
                t.reasoning_effort, t.permission_mode, r.full_name AS repo_full_name,
                r.setup_script
         FROM threads t
         LEFT JOIN repos r ON r.id = t.repo_id AND r.user_id = t.user_id
         WHERE t.id = $1 AND t.user_id = $2",
    )
    .bind(thread_id)
    .bind(user.id)
    .fetch_optional(&state.db)
    .await
    .map_err(db_error)?
    .ok_or(ApiError::NOT_FOUND)?;

    if row.repo_full_name.as_deref().is_some_and(|name| !crate::github::valid_repo_name(name)) {
        return Err(ApiError::BAD_REQUEST);
    }
    let git_token = match row.repo_full_name.as_deref() {
        Some(name) => crate::github_app::token_for_repo(&state, user.id, name, crate::github_app::RepoAccess::Clone).await?,
        None => None,
    };
    if row.sandbox_state == "stopping" {
        return Err(ApiError(StatusCode::CONFLICT, "compute_already_running"));
    }
    let reconnecting = row.sandbox_state == "running";
    if row.runner_mode != "agent37" {
        return Err(ApiError::BAD_REQUEST);
    }
    let stored_weight: Option<i64> = sqlx::query_scalar("SELECT weight FROM prefill_compute.disks WHERE app='code' AND resource_id=$1 AND user_id=$2")
        .bind(thread_id).bind(user.id).fetch_optional(&state.db).await.map_err(db_error)?;
    let weight = options
        .weight
        .or(stored_weight)
        .unwrap_or(row.compute_requested_weight);
    if reconnecting
        && (weight > prefill_compute::Limits::for_plan(&user.plan).max_weight
            || stored_weight.is_some_and(|size| size != weight))
    {
        return Err(ApiError(StatusCode::CONFLICT, "compute_size_unavailable"));
    }
    let reservation = if reconnecting {
        let run: Option<(Uuid, chrono::DateTime<Utc>)> = sqlx::query_as(
            "SELECT id,deadline FROM prefill_compute.runs WHERE app='code' AND resource_id=$1 AND user_id=$2 AND state='running' AND deadline>now()"
        ).bind(thread_id).bind(user.id).fetch_optional(&state.db).await.map_err(db_error)?;
        let (id, deadline) =
            run.ok_or(ApiError(StatusCode::CONFLICT, "compute_already_running"))?;
        prefill_compute::Reservation { id, deadline }
    } else {
        prefill_compute::reserve(&state.db, user.id, &user.plan, "code", thread_id, weight)
            .await
            .map_err(compute_error)?
    };
    let still_exists: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM threads WHERE id=$1 AND user_id=$2)")
            .bind(thread_id)
            .bind(user.id)
            .fetch_one(&state.db)
            .await
            .map_err(db_error)?;
    if !still_exists && reconnecting {
        return Err(ApiError::NOT_FOUND);
    }
    if !still_exists {
        prefill_compute::finish(&state.db, reservation.id, false)
            .await
            .map_err(db_error)?;
        prefill_compute::forget_disk(&state.db, "code", thread_id)
            .await
            .map_err(db_error)?;
        return Err(ApiError::NOT_FOUND);
    }
    let existing = row.sandbox_id.clone();
    let started = match existing {
        Some(existing) if reconnecting => Ok((existing, None)),
        Some(existing) => provider
            .start(&existing)
            .await
            .map(|info| (existing, info.preview_url)),
        None => provider
            .create(SandboxCreateSpec {
                name: format!("prefill-{}", &thread_id.simple().to_string()[..8]),
                template: state.default_sandbox_template.clone(),
                vcpu: (weight * 2) as u8,
                memory_mb: (weight * 4096) as u32,
            })
            .await
            .map(|info| (info.id, info.preview_url)),
    };
    let (sandbox_id, preview_url) = match started {
        Ok(info) => info,
        Err(e) => {
            // A provider timeout can mean a VM was created. Keep the reservation for
            // operator reconciliation instead of releasing capacity for an unknown VM.
            tracing::error!(error = %e, run_id = %reservation.id, "sandbox start uncertain");
            return Err(ApiError(StatusCode::BAD_GATEWAY, "sandbox_start_failed"));
        }
    };
    // Persist the provider id before any bootstrap, so the reaper can stop it.
    if let Err(e) = sqlx::query("UPDATE threads SET sandbox_id=$1, sandbox_provider='agent37', preview_url=COALESCE($2,preview_url) WHERE id=$3")
        .bind(&sandbox_id).bind(&preview_url).bind(thread_id).execute(&state.db).await {
        let _ = provider.stop(&sandbox_id).await;
        tracing::error!(error = %e, "could not persist sandbox id");
        return Err(db_error(e));
    }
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
        state
            .public_origin
            .replace("https://", "wss://")
            .replace("http://", "ws://")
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
        if reconnecting {
            None
        } else {
            row.setup_script.as_deref()
        },
    );
    let mut exec_env = vec![
        ("RUY_RUNNER_TOKEN".into(), runner_jwt),
        ("OPENAI_API_KEY".into(), llm_jwt.clone()),
        ("ANTHROPIC_API_KEY".into(), llm_jwt),
    ];
    if let Some(gh_tok) = git_token {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let basic = STANDARD.encode(format!("x-access-token:{gh_tok}"));
        exec_env.push(("GIT_CLONE_AUTH".into(), basic));
    }
    let exec_out = match provider.exec(&sandbox_id, &cmd, exec_env).await {
        Ok(output) => output,
        Err(e) => {
            tracing::error!(error = %e, sandbox_id = %sandbox_id, "agent37 exec failed");
            if provider.stop(&sandbox_id).await.is_ok() {
                let _ = prefill_compute::finish(&state.db, reservation.id, true).await;
            }
            return Err(ApiError(StatusCode::BAD_GATEWAY, "sandbox_exec_failed"));
        }
    };
    if exec_out.exit_code != 0 {
        tracing::error!(
            sandbox_id = %sandbox_id,
            exit_code = exec_out.exit_code,
            stdout = %exec_out.stdout,
            stderr = %exec_out.stderr,
            "sandbox bootstrap exited non-zero"
        );
        if provider.stop(&sandbox_id).await.is_ok() {
            let _ = prefill_compute::finish(&state.db, reservation.id, true).await;
        }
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

    prefill_compute::running(&state.db, reservation.id)
        .await
        .map_err(db_error)?;
    Ok(Json(
        json!({ "sandbox_id": sandbox_id, "sandbox_state": "running", "deadline": reservation.deadline, "weight": weight }),
    ))
}

fn compute_error(error: prefill_compute::Error) -> ApiError {
    match error {
        prefill_compute::Error::Limit(code) => ApiError(StatusCode::CONFLICT, code),
        prefill_compute::Error::Db(e) => db_error(e),
    }
}

/// Spawns the idle auto-sleep reaper that stops inactive Agent37 sandboxes to save compute cost.
pub fn spawn_idle_reaper(state: AppState, idle_sleep_secs: u64) {
    let Some(provider): Option<Arc<dyn SandboxProvider>> = state.sandbox.clone() else {
        return;
    };
    prefill_service_config::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(5));
        loop {
            tick.tick().await;
            // Stop pre-metering VMs after rollout. Their disks remain available for
            // the user to wake again under the new reservation policy.
            let legacy: Vec<(Uuid, Uuid, String)> = match sqlx::query_as(
                "WITH candidates AS (
                  SELECT t.id FROM threads t WHERE t.runner_mode='agent37'
                    AND t.sandbox_id IS NOT NULL AND (t.sandbox_state='running'
                      OR (t.sandbox_state='stopping' AND t.updated_at < now()-interval '60 seconds'))
                    AND NOT EXISTS (SELECT 1 FROM prefill_compute.runs r WHERE r.app='code'
                      AND r.resource_id=t.id AND r.state IN ('starting','running','stopping'))
                  FOR UPDATE OF t SKIP LOCKED LIMIT 25
                ) UPDATE threads t SET sandbox_state='stopping',updated_at=now()
                  FROM candidates c WHERE t.id=c.id RETURNING t.id,t.user_id,t.sandbox_id"
            ).fetch_all(&state.db).await {
                Ok(rows) => rows,
                Err(e) => { tracing::error!(error = %e, "legacy sandbox query failed"); continue; }
            };
            for (tid, uid, sid) in legacy {
                if provider.stop(&sid).await.is_ok() {
                    let _ = sqlx::query("INSERT INTO prefill_compute.disks(app,resource_id,user_id,retention_hours,weight,expires_at)
                        SELECT 'code',$1,$2,24,compute_requested_weight,now()+interval '24 hours' FROM threads WHERE id=$1
                        ON CONFLICT(app,resource_id) DO NOTHING")
                        .bind(tid).bind(uid).execute(&state.db).await;
                    let _ = sqlx::query(
                        "UPDATE threads SET sandbox_state='sleeping',updated_at=now() WHERE id=$1",
                    )
                    .bind(tid)
                    .execute(&state.db)
                    .await;
                }
            }
            // Only explicitly temporary workspaces may be destroyed on expiry.
            let expired: Vec<(Uuid, Uuid, String)> = match sqlx::query_as(
                "SELECT t.id,t.user_id,t.sandbox_id FROM threads t JOIN prefill_compute.disks d
                 ON d.app='code' AND d.resource_id=t.id AND d.user_id=t.user_id
                 WHERE t.compute_auto_delete AND t.sandbox_state='sleeping' AND t.sandbox_id IS NOT NULL AND d.expires_at<=now()
                 LIMIT 25",
            )
            .fetch_all(&state.db)
            .await
            {
                Ok(rows) => rows,
                Err(e) => {
                    tracing::error!(error = %e, "expired disk query failed");
                    Vec::new()
                }
            };
            for (tid, uid, sid) in expired {
                match prefill_compute::claim_expired(&state.db, uid, "code", tid).await {
                    Ok(true) => {}
                    Ok(false) => continue,
                    Err(e) => {
                        tracing::error!(error = ?e, "could not claim expired disk");
                        continue;
                    }
                }
                if let Err(e) = provider.destroy(&sid).await {
                    tracing::warn!(error = %e, sandbox_id = %sid, "expired disk deletion failed");
                    continue;
                }
                let cleanup = async {
                    let mut tx = state.db.begin().await?;
                    sqlx::query("UPDATE threads SET sandbox_id=NULL,preview_url=NULL,sandbox_state='expired',updated_at=now()
                        WHERE id=$1 AND sandbox_id=$2")
                        .bind(tid).bind(&sid).execute(&mut *tx).await?;
                    sqlx::query("DELETE FROM prefill_compute.disks WHERE app='code' AND resource_id=$1")
                        .bind(tid).execute(&mut *tx).await?;
                    tx.commit().await
                }.await;
                if let Err(e) = cleanup {
                    tracing::error!(error = %e, "expired disk cleanup failed");
                }
            }
            // Revalidate entitlements while VMs run. If accounts is unavailable, stop
            // rather than risk continuing past a revoked spending limit.
            let users: Vec<Uuid> = match sqlx::query_scalar(
                "SELECT DISTINCT user_id FROM prefill_compute.runs WHERE app='code' AND state IN ('starting','running')"
            ).fetch_all(&state.db).await {
                Ok(users) => users,
                Err(e) => { tracing::error!(error = %e, "compute users query failed"); continue; }
            };
            let revoked: Vec<Uuid> = stream::iter(users)
                .map(|uid| {
                    let state = &state;
                    async move {
                        let allowed = match state.accounts.compute_plan(uid).await {
                            Ok(plan) => match prefill_compute::usage(&state.db, uid, &plan).await {
                                Ok(usage) => {
                                    let allowance = usage.limits.hours_monthly.saturating_mul(3600)
                                        .saturating_add(usage.overage_cap_cents.saturating_mul(900));
                                    let oversized: bool = sqlx::query_scalar(
                                        "SELECT EXISTS(SELECT 1 FROM prefill_compute.runs WHERE user_id=$1 AND state IN ('starting','running','stopping') AND weight>$2)"
                                    ).bind(uid).bind(usage.limits.max_weight).fetch_one(&state.db).await.unwrap_or(true);
                                    usage.used_weighted_seconds.saturating_add(usage.reserved_weighted_seconds) <= allowance
                                        && usage.active <= usage.limits.concurrent && !oversized
                                }
                                Err(_) => false,
                            },
                            Err(_) => false,
                        };
                        if allowed { None } else { Some(uid) }
                    }
                }).buffer_unordered(16).filter_map(|x| async move { x }).collect().await;
            // Claim before stopping. Other replicas may run this reaper concurrently.
            let rows: Vec<(Uuid, Uuid, Uuid, String)> = match sqlx::query_as(
                "WITH candidates AS (
                    SELECT r.id FROM prefill_compute.runs r JOIN threads t ON t.id=r.resource_id
                    WHERE r.app='code' AND r.state IN ('running','stopping','starting')
                      AND t.sandbox_id IS NOT NULL
                      AND ((r.state='running' AND r.user_id=ANY($2)) OR (r.state='stopping' AND r.stopping_at < now()-interval '60 seconds') OR (r.state<>'stopping' AND r.deadline <= now())
                        OR (r.state='running' AND t.agent_state='idle'
                           AND t.last_active_at < now()-make_interval(secs=>$1)))
                    FOR UPDATE OF r SKIP LOCKED LIMIT 25
                 ), claimed AS (
                    UPDATE prefill_compute.runs r SET state='stopping', stopping_at=now()
                    FROM candidates c WHERE r.id=c.id RETURNING r.id,r.user_id,r.resource_id
                 )
                 SELECT c.id,c.user_id,c.resource_id,t.sandbox_id
                 FROM claimed c JOIN threads t ON t.id=c.resource_id"
            ).bind(idle_sleep_secs.min(300) as f64).bind(&revoked).fetch_all(&state.db).await {
                Ok(r) => r,
                Err(e) => { tracing::error!(error = %e, "compute reaper query failed"); continue; }
            };
            for (run, _uid, tid, sid) in rows {
                match provider.stop(&sid).await {
                    Ok(()) => {
                        let update = async {
                            sqlx::query("UPDATE threads SET sandbox_state='sleeping',updated_at=now() WHERE id=$1")
                                .bind(tid).execute(&state.db).await?;
                            sqlx::query("UPDATE prefill_compute.disks SET expires_at=now()+make_interval(hours=>retention_hours::int) WHERE app='code' AND resource_id=$1")
                                .bind(tid).execute(&state.db).await?;
                            prefill_compute::finish(&state.db, run, true).await
                        }.await;
                        if let Err(e) = update {
                            tracing::error!(error = %e, "compute settlement failed");
                        }
                    }
                    Err(e) => {
                        tracing::warn!(error = %e, sandbox_id = %sid, "failed to stop sandbox")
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
