use super::*;

pub async fn one(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Json<ThreadRow>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let mut row = sqlx::query_as::<_, ThreadRow>(
        "SELECT id, repo_id, title,
                CASE WHEN title = '' THEN (
                    SELECT payload FROM thread_events
                    WHERE thread_id = threads.id AND kind = 'user_prompt'
                    ORDER BY seq LIMIT 1
                ) END AS first_prompt, base_branch, branch_name, runner_mode, sandbox_state, compute_auto_delete,
                COALESCE((SELECT weight FROM prefill_compute.disks WHERE app='code' AND resource_id=threads.id),compute_requested_weight) AS compute_weight,
                EXISTS(SELECT 1 FROM prefill_compute.disks WHERE app='code' AND resource_id=threads.id AND user_id=threads.user_id) AS has_cloud_disk,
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
    row.resolve_title(&state.vault, user.id);
    Ok(Json(row))
}

#[derive(Deserialize)]
pub struct CleanupSetting {
    pub(super) enabled: bool,
}

pub async fn set_cleanup(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(body): Json<CleanupSetting>,
) -> Result<Json<ThreadRow>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let hours = prefill_compute::Limits::for_plan(&user.plan).retention_hours;
    let mut tx = state.db.begin().await.map_err(db_error)?;
    let current: Option<bool> = sqlx::query_scalar(
        "SELECT compute_auto_delete FROM threads WHERE user_id=$1 AND id=$2
         AND runner_mode='agent37' FOR UPDATE",
    )
    .bind(user.id)
    .bind(id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(db_error)?;
    if current.ok_or(ApiError::NOT_FOUND)? != body.enabled {
        // A pre-existing expiry may already be in the past. Start a full new
        // grace period on opt-in. Clearing expiry also invalidates stale sweeps.
        let updated = sqlx::query(
            "UPDATE prefill_compute.disks d SET retention_hours=$3,
             expires_at=CASE WHEN $4 AND NOT EXISTS (
                 SELECT 1 FROM prefill_compute.runs r WHERE r.app=d.app AND r.resource_id=d.resource_id
                 AND r.state IN ('starting','running','stopping'))
                 THEN now()+make_interval(hours=>($3::bigint)::int) ELSE NULL END
             WHERE d.user_id=$1 AND d.app='code' AND d.resource_id=$2 AND NOT d.deleting",
        )
        .bind(user.id)
        .bind(id)
        .bind(hours)
        .bind(body.enabled)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
        if updated.rows_affected() != 1 {
            return Err(ApiError(StatusCode::CONFLICT, "disk_unavailable"));
        }
        sqlx::query("UPDATE threads SET compute_auto_delete=$1 WHERE id=$2 AND user_id=$3")
            .bind(body.enabled)
            .bind(id)
            .bind(user.id)
            .execute(&mut *tx)
            .await
            .map_err(db_error)?;
    }
    tx.commit().await.map_err(db_error)?;
    one(State(state), headers, Path(id)).await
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
    // Release the quota slot atomically with the thread. A failed commit
    // leaves the thread available for a retry even after provider cleanup.
    let mut tx = state.db.begin().await.map_err(db_error)?;
    let res = sqlx::query("DELETE FROM threads WHERE id = $1 AND user_id = $2")
        .bind(id)
        .bind(user.id)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    if res.rows_affected() == 0 {
        return Err(ApiError::NOT_FOUND);
    }
    sqlx::query("DELETE FROM prefill_compute.disks WHERE app='code' AND resource_id=$1 AND user_id=$2")
        .bind(id)
        .bind(user.id)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    tx.commit().await.map_err(db_error)?;
    Ok(StatusCode::NO_CONTENT)
}
