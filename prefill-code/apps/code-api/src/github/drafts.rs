use super::*;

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
