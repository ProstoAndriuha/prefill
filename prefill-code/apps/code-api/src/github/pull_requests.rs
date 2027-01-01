use super::*;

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
