use super::*;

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
    // A live runner may own terminal sessions and an active agent turn.
    // Defer binary replacement until a subsequent actual startup.
    if reconnecting && state.hub.runner_ready(thread_id).await {
        if let Some(ref sandbox_id) = row.sandbox_id {
            return Ok(Json(json!({"sandbox_id": sandbox_id, "sandbox_state": "running",
                "deadline": reservation.deadline, "weight": weight})));
        }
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
