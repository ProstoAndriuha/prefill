use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::{
    accounts::{db_error, session_user},
    util::ApiError,
    AppState,
};

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct RepoRow {
    pub id: Uuid,
    pub github_repo_id: i64,
    pub full_name: String,
    pub default_branch: String,
    pub private: bool,
    pub setup_script: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct UpsertRepoBody {
    pub github_repo_id: i64,
    pub full_name: String,
    pub default_branch: Option<String>,
    pub private: Option<bool>,
    pub setup_script: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateRepoBody {
    pub setup_script: Option<String>,
    pub env_vars: Option<serde_json::Map<String, Value>>,
}

#[derive(Debug, Deserialize)]
pub struct CreatePrBody {
    pub title: String,
    pub body: Option<String>,
    pub commit_message: Option<String>,
    pub github_token: Option<String>,
}

pub async fn list_repos(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<RepoRow>>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let rows = sqlx::query_as::<_, RepoRow>(
        "SELECT id, github_repo_id, full_name, default_branch, private, setup_script, created_at, updated_at
         FROM repos
         WHERE user_id = $1
         ORDER BY full_name ASC",
    )
    .bind(user.id)
    .fetch_all(&state.db)
    .await
    .map_err(db_error)?;
    Ok(Json(rows))
}

pub async fn upsert_repo(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<UpsertRepoBody>,
) -> Result<(StatusCode, Json<RepoRow>), ApiError> {
    let user = session_user(&state, &headers).await?;
    let full_name = body.full_name.trim();
    if !full_name.contains('/') || full_name.len() > 200 {
        return Err(ApiError::BAD_REQUEST);
    }
    let row = sqlx::query_as::<_, RepoRow>(
        "INSERT INTO repos (user_id, github_repo_id, full_name, default_branch, private, setup_script)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (user_id, github_repo_id)
         DO UPDATE SET
            full_name = EXCLUDED.full_name,
            default_branch = EXCLUDED.default_branch,
            private = EXCLUDED.private,
            setup_script = COALESCE(EXCLUDED.setup_script, repos.setup_script),
            updated_at = now()
         RETURNING id, github_repo_id, full_name, default_branch, private, setup_script, created_at, updated_at",
    )
    .bind(user.id)
    .bind(body.github_repo_id)
    .bind(full_name)
    .bind(body.default_branch.as_deref().unwrap_or("main"))
    .bind(body.private.unwrap_or(true))
    .bind(body.setup_script.as_deref())
    .fetch_one(&state.db)
    .await
    .map_err(db_error)?;
    Ok((StatusCode::CREATED, Json(row)))
}

pub async fn update_repo(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(body): Json<UpdateRepoBody>,
) -> Result<Json<RepoRow>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let (env_ct, env_nonce) = match body.env_vars {
        Some(map) => {
            let bytes = serde_json::to_vec(&map).map_err(|_| ApiError::BAD_REQUEST)?;
            let (ct, nonce) = state.vault.encrypt(user.id, &bytes)?;
            (Some(ct), Some(nonce))
        }
        None => (None, None),
    };
    let row = sqlx::query_as::<_, RepoRow>(
        "UPDATE repos
         SET setup_script = COALESCE($1, setup_script),
             env_ciphertext = COALESCE($2, env_ciphertext),
             env_nonce = COALESCE($3, env_nonce),
             updated_at = now()
         WHERE id = $4 AND user_id = $5
         RETURNING id, github_repo_id, full_name, default_branch, private, setup_script, created_at, updated_at",
    )
    .bind(body.setup_script.as_deref())
    .bind(env_ct)
    .bind(env_nonce)
    .bind(id)
    .bind(user.id)
    .fetch_optional(&state.db)
    .await
    .map_err(db_error)?
    .ok_or(ApiError::NOT_FOUND)?;
    Ok(Json(row))
}

/// Commits/pushes via the attached runner RPC and opens a GitHub PR (`POST /code/api/threads/{id}/pr`).
pub async fn create_pr(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(thread_id): Path<Uuid>,
    Json(body): Json<CreatePrBody>,
) -> Result<Json<Value>, ApiError> {
    let user = session_user(&state, &headers).await?;
    if body.title.trim().is_empty() {
        return Err(ApiError::BAD_REQUEST);
    }

    #[derive(sqlx::FromRow)]
    struct PrContext {
        base_branch: String,
        branch_name: Option<String>,
        full_name: Option<String>,
    }
    let ctx = sqlx::query_as::<_, PrContext>(
        "SELECT t.base_branch, t.branch_name, r.full_name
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

    let branch = ctx
        .branch_name
        .unwrap_or_else(|| format!("ruy/{}", &thread_id.simple().to_string()[..8]));
    let commit_msg = body.commit_message.as_deref().unwrap_or(&body.title);

    let push_res = state
        .hub
        .call_rpc(
            thread_id,
            "git.commit_and_push",
            json!({
                "message": commit_msg,
                "branch": branch,
            }),
        )
        .await?;

    let Some(full_name) = ctx.full_name else {
        return Ok(Json(json!({ "pushed": push_res, "pr_url": null })));
    };
    let saved_gh = crate::providers::resolve_github_token(&state, user.id).await;
    let Some(gh_token) = body
        .github_token
        .as_deref()
        .filter(|s| !s.is_empty())
        .or(saved_gh.as_deref())
        .or(state.github_fallback_token.as_deref())
    else {
        return Ok(Json(json!({
            "pushed": push_res,
            "pr_url": format!("https://github.com/{full_name}/compare/{}...{branch}?expand=1", ctx.base_branch),
        })));
    };

    let pr_resp = state
        .http
        .post(format!("https://api.github.com/repos/{full_name}/pulls"))
        .header("User-Agent", "prefill-code")
        .header("Accept", "application/vnd.github+json")
        .bearer_auth(gh_token)
        .json(&json!({
            "title": body.title.trim(),
            "body": body.body.as_deref().unwrap_or(""),
            "head": branch,
            "base": ctx.base_branch,
        }))
        .send()
        .await
        .map_err(|e| {
            tracing::error!(error = %e, "github create PR request failed");
            ApiError(StatusCode::BAD_GATEWAY, "github_pr_failed")
        })?;

    if !pr_resp.status().is_success() {
        return Err(ApiError(StatusCode::BAD_GATEWAY, "github_pr_failed"));
    }
    let pr_json: Value = pr_resp.json().await.map_err(|_| ApiError::SERVER)?;
    let pr_url = pr_json
        .get("html_url")
        .and_then(Value::as_str)
        .map(ToOwned::to_owned);
    let pr_number = pr_json
        .get("number")
        .and_then(Value::as_i64)
        .map(|n| n as i32);

    sqlx::query("UPDATE threads SET pr_url = $1, pr_number = $2, updated_at = now() WHERE id = $3")
        .bind(&pr_url)
        .bind(pr_number)
        .bind(thread_id)
        .execute(&state.db)
        .await
        .map_err(db_error)?;

    Ok(Json(json!({
        "pushed": push_res,
        "pr_url": pr_url,
        "pr_number": pr_number,
    })))
}
