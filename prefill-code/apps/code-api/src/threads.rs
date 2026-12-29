use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    accounts::{db_error, session_user},
    util::ApiError,
    AppState,
};

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct ThreadRow {
    pub id: Uuid,
    pub repo_id: Option<Uuid>,
    pub title: String,
    pub base_branch: String,
    pub branch_name: Option<String>,
    pub runner_mode: String,
    pub sandbox_state: String,
    #[sqlx(default)]
    pub compute_weight: Option<i64>,
    #[sqlx(default)]
    pub compute_expires_at: Option<DateTime<Utc>>,
    #[sqlx(default)]
    pub compute_auto_delete: bool,
    pub runner_id: Option<Uuid>,
    pub agent_state: String,
    pub provider: String,
    pub model: String,
    pub reasoning_effort: String,
    pub permission_mode: String,
    pub pr_url: Option<String>,
    pub pr_number: Option<i32>,
    pub total_input_tok: i64,
    pub total_output_tok: i64,
    pub total_cache_tok: i64,
    pub sandbox_active_s: i64,
    pub last_active_at: DateTime<Utc>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct ListQuery {
    pub repo_id: Option<Uuid>,
    pub limit: Option<i64>,
    pub before: Option<DateTime<Utc>>,
    pub before_id: Option<Uuid>,
}

#[derive(Debug, Deserialize)]
pub struct CreateThreadBody {
    pub repo_id: Option<Uuid>,
    pub title: Option<String>,
    pub base_branch: Option<String>,
    pub runner_mode: Option<String>,
    pub runner_id: Option<Uuid>,
    pub provider: Option<String>,
    pub model: Option<String>,
    pub reasoning_effort: Option<String>,
    pub permission_mode: Option<String>,
    pub compute_weight: Option<i64>,
    pub compute_auto_delete: Option<bool>,
}

fn valid_model_id(model: &str) -> bool {
    !model.is_empty()
        && model.len() <= 200
        && model.bytes().all(|c| {
            c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_' | b'-' | b'/' | b':' | b'@' | b'+')
        })
}

fn valid_reasoning_effort(effort: &str) -> bool {
    matches!(effort, "off" | "low" | "medium" | "high" | "xhigh" | "max")
}

pub async fn list(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<ListQuery>,
) -> Result<Json<Vec<ThreadRow>>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let limit = q.limit.unwrap_or(50).clamp(1, 200);
    if q.before.is_some() != q.before_id.is_some() {
        return Err(ApiError::BAD_REQUEST);
    }
    let rows = sqlx::query_as::<_, ThreadRow>(
        "SELECT id, repo_id, title, base_branch, branch_name, runner_mode, sandbox_state, compute_auto_delete,
                COALESCE((SELECT weight FROM prefill_compute.disks WHERE app='code' AND resource_id=threads.id),compute_requested_weight) AS compute_weight,
                (SELECT expires_at FROM prefill_compute.disks WHERE app='code' AND resource_id=threads.id) AS compute_expires_at,
                runner_id, agent_state, provider, model, reasoning_effort, permission_mode,
                pr_url, pr_number, total_input_tok, total_output_tok, total_cache_tok,
                sandbox_active_s, last_active_at, created_at, updated_at
         FROM threads
         WHERE user_id = $1 AND ($2::uuid IS NULL OR repo_id = $2)
           AND ($4::timestamptz IS NULL OR (updated_at, id) < ($4, $5::uuid))
         ORDER BY updated_at DESC, id DESC
         LIMIT $3",
    )
    .bind(user.id)
    .bind(q.repo_id)
    .bind(limit)
    .bind(q.before)
    .bind(q.before_id)
    .fetch_all(&state.db)
    .await
    .map_err(db_error)?;
    Ok(Json(rows))
}

pub async fn create(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<CreateThreadBody>,
) -> Result<(StatusCode, Json<ThreadRow>), ApiError> {
    let user = session_user(&state, &headers).await?;
    let weight = body.compute_weight.unwrap_or(1);
    let max_weight = prefill_compute::Limits::for_plan(&user.plan).max_weight;
    if !matches!(weight, 1 | 2 | 4) || weight > max_weight {
        return Err(ApiError(StatusCode::CONFLICT, "compute_size_unavailable"));
    }
    let runner_mode = body.runner_mode.as_deref().unwrap_or("agent37");
    if !matches!(runner_mode, "agent37" | "local") {
        return Err(ApiError::BAD_REQUEST);
    }
    let title = body
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("New thread");
    let base_branch = body.base_branch.as_deref().unwrap_or("main");
    let provider = body.provider.as_deref().unwrap_or("anthropic");
    let model = body.model.as_deref().unwrap_or("claude-sonnet-4-5");
    let reasoning_effort = body.reasoning_effort.as_deref().unwrap_or("low");
    if !valid_model_id(model) || !valid_reasoning_effort(reasoning_effort) {
        return Err(ApiError::BAD_REQUEST);
    }
    if matches!(reasoning_effort, "xhigh" | "max") {
        // Local runners may use older Ruy binaries and bypass the Code proxy.
        if runner_mode != "agent37"
            || !crate::model_catalog::supports_effort(provider, model, reasoning_effort).await?
        {
            return Err(ApiError::BAD_REQUEST);
        }
    }
    let permission_mode = body.permission_mode.as_deref().unwrap_or("auto");
    let id = Uuid::new_v4();
    let short_id = &id.simple().to_string()[..8];
    let branch_name = format!("ruy/{short_id}");

    let row = sqlx::query_as::<_, ThreadRow>(
        "INSERT INTO threads (
            id, user_id, repo_id, title, base_branch, branch_name, runner_mode,
            sandbox_provider, runner_id, provider, model, reasoning_effort, permission_mode, compute_requested_weight, compute_auto_delete
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
         RETURNING id, repo_id, title, base_branch, branch_name, runner_mode, sandbox_state,
                   compute_requested_weight AS compute_weight, compute_auto_delete, runner_id, agent_state, provider, model, reasoning_effort, permission_mode,
                   pr_url, pr_number, total_input_tok, total_output_tok, total_cache_tok,
                   sandbox_active_s, last_active_at, created_at, updated_at",
    )
    .bind(id)
    .bind(user.id)
    .bind(body.repo_id)
    .bind(title)
    .bind(base_branch)
    .bind(&branch_name)
    .bind(runner_mode)
    .bind((runner_mode == "agent37").then_some("agent37"))
    .bind(body.runner_id)
    .bind(provider)
    .bind(model)
    .bind(reasoning_effort)
    .bind(permission_mode)
    .bind(weight)
    .bind(runner_mode == "agent37" && body.compute_auto_delete.unwrap_or(false))
    .fetch_one(&state.db)
    .await
    .map_err(db_error)?;
    Ok((StatusCode::CREATED, Json(row)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_model_ids() {
        for model in [
            "gpt-5",
            "anthropic/claude-sonnet-4.5",
            "openrouter/model:free",
            "@cf/meta/model",
        ] {
            assert!(valid_model_id(model), "{model}");
        }
        for model in ["", " ", "gpt-5'; echo unsafe", "model\nother", "$(whoami)"] {
            assert!(!valid_model_id(model), "{model}");
        }
        assert!(!valid_model_id(&"a".repeat(201)));
    }

    #[test]
    fn validates_reasoning_effort() {
        for effort in ["off", "low", "medium", "high", "xhigh", "max"] {
            assert!(valid_reasoning_effort(effort));
        }
        for effort in ["", "extreme", "low'; echo unsafe"] {
            assert!(!valid_reasoning_effort(effort));
        }
    }
}

pub async fn one(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Json<ThreadRow>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let row = sqlx::query_as::<_, ThreadRow>(
        "SELECT id, repo_id, title, base_branch, branch_name, runner_mode, sandbox_state, compute_auto_delete,
                COALESCE((SELECT weight FROM prefill_compute.disks WHERE app='code' AND resource_id=threads.id),compute_requested_weight) AS compute_weight,
                (SELECT expires_at FROM prefill_compute.disks WHERE app='code' AND resource_id=threads.id) AS compute_expires_at,
                runner_id, agent_state, provider, model, reasoning_effort, permission_mode,
                pr_url, pr_number, total_input_tok, total_output_tok, total_cache_tok,
                sandbox_active_s, last_active_at, created_at, updated_at
         FROM threads
         WHERE id = $1 AND user_id = $2",
    )
    .bind(id)
    .bind(user.id)
    .fetch_optional(&state.db)
    .await
    .map_err(db_error)?
    .ok_or(ApiError::NOT_FOUND)?;
    Ok(Json(row))
}

pub async fn delete(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    let user = session_user(&state, &headers).await?;
    let sandbox_id: Option<Option<String>> =
        sqlx::query_scalar("SELECT sandbox_id FROM threads WHERE id=$1 AND user_id=$2")
            .bind(id)
            .bind(user.id)
            .fetch_optional(&state.db)
            .await
            .map_err(db_error)?;
    let sandbox_id = sandbox_id.ok_or(ApiError::NOT_FOUND)?;
    prefill_compute::begin_delete(&state.db, user.id, "code", id)
        .await
        .map_err(|e| match e {
            prefill_compute::Error::Db(e) => db_error(e),
            prefill_compute::Error::Limit(code) => ApiError(StatusCode::CONFLICT, code),
        })?;
    // Do not discard the database reference until the provider confirms deletion.
    if let Some(sid) = sandbox_id {
        let provider = state.sandbox.as_ref().ok_or(ApiError(
            StatusCode::SERVICE_UNAVAILABLE,
            "sandbox_unconfigured",
        ))?;
        provider.destroy(&sid).await.map_err(|e| {
            tracing::error!(error = %e, "sandbox deletion failed");
            ApiError(StatusCode::BAD_GATEWAY, "sandbox_delete_failed")
        })?;
        sqlx::query("UPDATE threads SET sandbox_id=NULL WHERE id=$1 AND user_id=$2")
            .bind(id)
            .bind(user.id)
            .execute(&state.db)
            .await
            .map_err(db_error)?;
    }
    let res = sqlx::query("DELETE FROM threads WHERE id = $1 AND user_id = $2")
        .bind(id)
        .bind(user.id)
        .execute(&state.db)
        .await
        .map_err(db_error)?;
    if res.rows_affected() == 0 {
        return Err(ApiError::NOT_FOUND);
    }
    prefill_compute::forget_disk(&state.db, "code", id)
        .await
        .map_err(db_error)?;
    Ok(StatusCode::NO_CONTENT)
}
