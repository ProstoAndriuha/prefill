use axum::{
    Json,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use uuid::Uuid;

use crate::{
    AppState,
    accounts::{db_error, session_user},
    util::ApiError,
};

pub(crate) fn valid_repo_name(name: &str) -> bool {
    let Some((owner, repo)) = name.split_once('/') else {
        return false;
    };
    let valid = |part: &str| {
        !part.is_empty()
            && part != "."
            && part != ".."
            && part
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
    };
    name.len() <= 200 && valid(owner) && valid(repo)
}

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
    pub draft: Option<bool>,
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
    let mut full_name = body.full_name.trim().to_owned();
    let mut repo_id = body.github_repo_id;
    let mut default_branch = body.default_branch.clone().unwrap_or_else(|| "main".into());
    let mut private = body.private.unwrap_or(true);
    if !valid_repo_name(&full_name) {
        return Err(ApiError::BAD_REQUEST);
    }
    // Connected users can register only repositories GitHub confirms they can access.
    // Resolve manual IDs and metadata from GitHub rather than trusting browser input.
    if let Some(repos) = crate::github_app::accessible(&state, user.id).await? {
        let repo = repos.iter().find(|r| r.full_name.eq_ignore_ascii_case(&full_name))
            .ok_or(ApiError(StatusCode::FORBIDDEN, "github_repository_inaccessible"))?;
        full_name = repo.full_name.clone();
        repo_id = repo.github_repo_id;
        default_branch = repo.default_branch.clone();
        private = repo.private;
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
    .bind(repo_id)
    .bind(&full_name)
    .bind(&default_branch)
    .bind(private)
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

/// Remove a saved project once all of its threads have been deleted.
pub async fn delete_repo(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    let user = session_user(&state, &headers).await?;
    let mut tx = state.db.begin().await.map_err(db_error)?;
    let found: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM repos WHERE id=$1 AND user_id=$2 FOR UPDATE",
    )
    .bind(id)
    .bind(user.id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(db_error)?;
    if found.is_none() {
        return Err(ApiError::NOT_FOUND);
    }
    let linked: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM threads WHERE repo_id=$1)")
        .bind(id)
        .fetch_one(&mut *tx)
        .await
        .map_err(db_error)?;
    if linked {
        return Err(ApiError(StatusCode::CONFLICT, "project_has_threads"));
    }
    sqlx::query("DELETE FROM repos WHERE id=$1 AND user_id=$2")
        .bind(id)
        .bind(user.id)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    tx.commit().await.map_err(db_error)?;
    Ok(StatusCode::NO_CONTENT)
}

/// Commits/pushes via the attached runner RPC and opens a GitHub PR (`POST /code/api/threads/{id}/pr`).
pub async fn create_pr(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(thread_id): Path<Uuid>,
    Json(body): Json<CreatePrBody>,
) -> Result<Json<Value>, ApiError> {
    let user = session_user(&state, &headers).await?;
    if body.title.trim().is_empty()
        || body.title.len() > 500
        || body.body.as_ref().is_some_and(|s| s.len() > 100_000)
    {
        return Err(ApiError::BAD_REQUEST);
    }

    #[derive(sqlx::FromRow)]
    struct PrContext {
        base_branch: String,
        branch_name: Option<String>,
        full_name: Option<String>,
        pr_number: Option<i32>,
    }
    let ctx = sqlx::query_as::<_, PrContext>(
        "SELECT t.base_branch, t.branch_name, r.full_name, t.pr_number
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

    if ctx.pr_number.is_some() {
        return Err(ApiError(StatusCode::CONFLICT, "pull_request_exists"));
    }
    if ctx
        .full_name
        .as_deref()
        .is_some_and(|name| !valid_repo_name(name))
    {
        return Err(ApiError::BAD_REQUEST);
    }

    let branch = ctx
        .branch_name
        .unwrap_or_else(|| format!("ruy/{}", &thread_id.simple().to_string()[..8]));
    let commit_msg = body.commit_message.as_deref().unwrap_or(&body.title);

    let saved_gh = match ctx.full_name.as_deref() {
        Some(name) => crate::github_app::token_for_repo(&state, user.id, name, crate::github_app::RepoAccess::Publish).await?,
        None => None,
    };
    let gh_token = body.github_token.as_deref().filter(|s| !s.is_empty()).or(saved_gh.as_deref());
    if let Some(token) = gh_token {
        state.hub.send_to_runner(thread_id, json!({"type":"token_refresh", "git_token":token})).await?;
    }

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
    let Some(gh_token) = gh_token else {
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
            "draft": body.draft.unwrap_or(false),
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

#[derive(Debug, Deserialize, Serialize, Default)]
pub struct PrDraft {
    pub title: String,
    pub body: String,
    pub draft: bool,
}

/// Save preparation locally to the thread. This does not push or publish anything.
pub async fn save_pr_draft(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(thread_id): Path<Uuid>,
    Json(draft): Json<PrDraft>,
) -> Result<Json<PrDraft>, ApiError> {
    let user = session_user(&state, &headers).await?;
    if draft.title.len() > 500 || draft.body.len() > 100_000 {
        return Err(ApiError::BAD_REQUEST);
    }
    let bytes = serde_json::to_vec(&draft).map_err(|_| ApiError::BAD_REQUEST)?;
    let (ciphertext, nonce) = state.vault.encrypt(user.id, &bytes)?;
    let result = sqlx::query("UPDATE threads SET pr_draft_ciphertext = $1, pr_draft_nonce = $2 WHERE id = $3 AND user_id = $4")
        .bind(ciphertext)
        .bind(nonce)
        .bind(thread_id)
        .bind(user.id)
        .execute(&state.db)
        .await
        .map_err(db_error)?;
    if result.rows_affected() == 0 {
        return Err(ApiError::NOT_FOUND);
    }
    Ok(Json(draft))
}

/// Read stored preparation and, for an existing PR, its current GitHub status.
pub async fn pr_status(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(thread_id): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let user = session_user(&state, &headers).await?;
    #[derive(sqlx::FromRow)]
    struct Context {
        pr_draft_ciphertext: Option<Vec<u8>>,
        pr_draft_nonce: Option<Vec<u8>>,
        pr_snapshot_ciphertext: Option<Vec<u8>>,
        pr_snapshot_nonce: Option<Vec<u8>>,
        pr_url: Option<String>,
        pr_number: Option<i32>,
        full_name: Option<String>,
    }
    let ctx = sqlx::query_as::<_, Context>(
        "SELECT t.pr_draft_ciphertext, t.pr_draft_nonce, t.pr_snapshot_ciphertext, t.pr_snapshot_nonce,
         t.pr_url, t.pr_number, r.full_name FROM threads t
         LEFT JOIN repos r ON r.id = t.repo_id AND r.user_id = t.user_id
         WHERE t.id = $1 AND t.user_id = $2",
    )
    .bind(thread_id)
    .bind(user.id)
    .fetch_optional(&state.db)
    .await
    .map_err(db_error)?
    .ok_or(ApiError::NOT_FOUND)?;
    let decrypt_json =
        |ciphertext: Option<Vec<u8>>, nonce: Option<Vec<u8>>| -> Result<Option<Value>, ApiError> {
            match (ciphertext, nonce) {
                (Some(ciphertext), Some(nonce)) => {
                    let bytes = state.vault.decrypt(user.id, &ciphertext, &nonce)?;
                    serde_json::from_slice(&bytes)
                        .map(Some)
                        .map_err(|_| ApiError::SERVER)
                }
                (None, None) => Ok(None),
                _ => Err(ApiError::SERVER),
            }
        };
    let draft =
        decrypt_json(ctx.pr_draft_ciphertext, ctx.pr_draft_nonce)?.unwrap_or_else(|| json!({}));
    let snapshot = decrypt_json(ctx.pr_snapshot_ciphertext, ctx.pr_snapshot_nonce)?;
    let mut result = json!({"draft": draft, "url": ctx.pr_url, "number": ctx.pr_number,
        "status": null, "checks": [], "comments": [], "remote_error": null, "checked_at": null});
    if let Some(snapshot) = snapshot {
        for key in ["status", "checks", "comments", "checked_at"] {
            if let Some(value) = snapshot.get(key) {
                result[key] = value.clone();
            }
        }
    }
    let (Some(number), Some(repo)) = (ctx.pr_number, ctx.full_name) else {
        return Ok(Json(result));
    };
    if !valid_repo_name(&repo) {
        result["remote_error"] = json!("Repository name is invalid.");
        return Ok(Json(result));
    }
    let token = crate::github_app::token_for_repo(&state, user.id, &repo, crate::github_app::RepoAccess::Review).await?;
    let Some(token) = token else {
        result["remote_error"] = json!("Connect GitHub to refresh pull request details.");
        return Ok(Json(result));
    };
    let base = format!("https://api.github.com/repos/{repo}");
    let fetch = |url: String| {
        let client = state.http.clone();
        let token = token.clone();
        async move {
            client
                .get(url)
                .timeout(std::time::Duration::from_secs(10))
                .header("User-Agent", "prefill-code")
                .header("Accept", "application/vnd.github+json")
                .bearer_auth(token)
                .send()
                .await
                .ok()?
                .error_for_status()
                .ok()?
                .json::<Value>()
                .await
                .ok()
        }
    };
    let Some(pr) = fetch(format!("{base}/pulls/{number}")).await else {
        result["remote_error"] = json!("Could not refresh pull request details from GitHub.");
        return Ok(Json(result));
    };
    result["status"] = json!({"state": pr["state"], "merged": pr["merged"],
        "draft": pr["draft"], "title": pr["title"]});
    if let Some(sha) = pr["head"]["sha"].as_str() {
        if let Some(checks) = fetch(format!("{base}/commits/{sha}/check-runs?per_page=100")).await {
            result["checks"] = checks
                .get("check_runs")
                .filter(|v| v.is_array())
                .cloned()
                .unwrap_or_else(|| json!([]));
        } else {
            result["remote_error"] = json!("Could not refresh GitHub checks.");
        }
    }
    if let Some(comments) = fetch(format!("{base}/pulls/{number}/comments?per_page=100")).await {
        result["comments"] = comments;
    } else {
        result["remote_error"] = json!("Could not refresh GitHub review comments.");
    }
    if result["remote_error"].is_null() {
        result["checked_at"] = json!(Utc::now());
        let bytes = serde_json::to_vec(&result).map_err(|_| ApiError::SERVER)?;
        let (ciphertext, nonce) = state.vault.encrypt(user.id, &bytes)?;
        sqlx::query("UPDATE threads SET pr_snapshot_ciphertext = $1, pr_snapshot_nonce = $2 WHERE id = $3 AND user_id = $4")
            .bind(ciphertext)
            .bind(nonce)
            .bind(thread_id)
            .bind(user.id)
            .execute(&state.db)
            .await
            .map_err(db_error)?;
    }
    Ok(Json(result))
}

#[cfg(test)]
mod tests {
    use super::valid_repo_name;

    #[test]
    fn repository_names_are_limited_to_github_paths() {
        assert!(valid_repo_name("example-org/my_repo.rs"));
        for invalid in [
            "",
            "owner",
            "../repo",
            "owner/..",
            "owner/repo/extra",
            "owner/repo?x=1",
            "owner/%2f",
        ] {
            assert!(!valid_repo_name(invalid), "{invalid}");
        }
    }
}
