use super::*;

#[derive(Serialize, Deserialize)]
pub(super) struct PromptData {
    pub(super) thread_id: Uuid,
    pub(super) request_id: Uuid,
    pub(super) text: String,
}

#[derive(Serialize, Deserialize)]
pub(super) struct SealedPrompt {
    pub(super) request_id: Uuid,
    pub(super) ciphertext: String,
    pub(super) nonce: String,
}

pub(super) fn seal_prompt(
    vault: &crate::vault::VaultKey,
    user_id: Uuid,
    prompt: &PromptData,
) -> Result<Value, ApiError> {
    let bytes = serde_json::to_vec(prompt).map_err(|_| ApiError::SERVER)?;
    let (ciphertext, nonce) = vault.encrypt(user_id, &bytes)?;
    serde_json::to_value(SealedPrompt {
        request_id: prompt.request_id,
        ciphertext: STANDARD.encode(ciphertext),
        nonce: STANDARD.encode(nonce),
    })
    .map_err(|_| ApiError::SERVER)
}

pub(crate) fn open_prompt(
    vault: &crate::vault::VaultKey,
    user_id: Uuid,
    thread_id: Uuid,
    payload: &Value,
) -> Result<Value, ApiError> {
    let sealed: SealedPrompt = serde_json::from_value(payload.clone()).map_err(|_| ApiError::SERVER)?;
    let ciphertext = STANDARD.decode(sealed.ciphertext).map_err(|_| ApiError::SERVER)?;
    let nonce = STANDARD.decode(sealed.nonce).map_err(|_| ApiError::SERVER)?;
    let bytes = vault.decrypt(user_id, &ciphertext, &nonce)?;
    let prompt: PromptData = serde_json::from_slice(&bytes).map_err(|_| ApiError::SERVER)?;
    if prompt.thread_id != thread_id || prompt.request_id != sealed.request_id {
        return Err(ApiError::SERVER);
    }
    Ok(json!({ "request_id": prompt.request_id, "text": prompt.text }))
}

// All event writers lock the parent row, so sequence allocation is serialized
// across prompt submissions and runner events, including across API processes.
pub(super) async fn lock_thread(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, thread_id: Uuid) -> Result<(), ApiError> {
    sqlx::query("SELECT id FROM threads WHERE id = $1 FOR UPDATE")
        .bind(thread_id)
        .fetch_one(&mut **tx)
        .await
        .map_err(db_error)?;
    Ok(())
}

pub(super) async fn insert_event(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    thread_id: Uuid,
    kind: &str,
    payload: &Value,
) -> Result<i64, ApiError> {
    sqlx::query_scalar(
        "INSERT INTO thread_events (thread_id, seq, kind, payload)
         VALUES ($1, COALESCE((SELECT MAX(seq) FROM thread_events WHERE thread_id = $1), 0) + 1, $2, $3)
         RETURNING seq",
    )
    .bind(thread_id)
    .bind(kind)
    .bind(payload)
    .fetch_one(&mut **tx)
    .await
    .map_err(db_error)
}

/// Persist and dispatch a prompt once. A repeated request returns its original
/// acknowledgement. Only authenticated thread owners reach this socket.
pub(crate) async fn accept_prompt(
    state: &AppState,
    user_id: Uuid,
    thread_id: Uuid,
    cmd: &Value,
) -> Result<Option<BroadcastEvent>, ApiError> {
    // Older browser tabs do not supply an id. They still receive a durable
    // prompt event, though only clients with ids can retry idempotently.
    let request_id = match cmd.get("request_id") {
        None => Uuid::new_v4(),
        Some(value) => value.as_str().and_then(|s| Uuid::parse_str(s).ok())
            .ok_or(ApiError::BAD_REQUEST)?,
    };
    let text = cmd.get("text").and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty() && s.len() <= 128 * 1024)
        .ok_or(ApiError::BAD_REQUEST)?;
    let mut tx = state.db.begin().await.map_err(db_error)?;
    lock_thread(&mut tx, thread_id).await?;
    let owned: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM threads WHERE id = $1 AND user_id = $2)")
        .bind(thread_id).bind(user_id).fetch_one(&mut *tx).await.map_err(db_error)?;
    if !owned { return Err(ApiError::NOT_FOUND); }
    let existing: Option<(i64, Value)> = sqlx::query_as(
        "SELECT seq, payload FROM thread_events
         WHERE thread_id = $1 AND kind = 'user_prompt' AND payload->>'request_id' = $2",
    )
    .bind(thread_id)
    .bind(request_id.to_string())
    .fetch_optional(&mut *tx)
    .await
    .map_err(db_error)?;
    if let Some((seq, stored)) = existing {
        let payload = open_prompt(&state.vault, user_id, thread_id, &stored)?;
        if payload.get("text").and_then(Value::as_str) != Some(text) {
            return Err(ApiError::BAD_REQUEST);
        }
        return Ok(Some(BroadcastEvent { seq, kind: "user_prompt".into(), payload }));
    }
    if let Some(selection) = cmd.get("selection") {
        let model = selection.get("model").and_then(Value::as_str)
            .filter(|m| crate::threads::valid_model_id(m)).ok_or(ApiError::BAD_REQUEST)?;
        let effort = selection.get("effort").and_then(Value::as_str)
            .filter(|e| crate::threads::valid_reasoning_effort(e)).ok_or(ApiError::BAD_REQUEST)?;
        let provider = selection.get("provider").and_then(Value::as_str).ok_or(ApiError::BAD_REQUEST)?;
        if matches!(effort, "max" | "xhigh")
            && !crate::model_catalog::supports_effort(provider, model, effort).await?
        {
            return Err(ApiError::BAD_REQUEST);
        }
        let changed = sqlx::query(
            "UPDATE threads SET model=$3, reasoning_effort=$4
             WHERE id=$1 AND user_id=$2 AND provider=$5 AND runner_mode='agent37'
             AND agent_state IN ('idle','failed')",
        )
        .bind(thread_id).bind(user_id).bind(model).bind(effort).bind(provider)
        .execute(&mut *tx).await.map_err(db_error)?;
        if changed.rows_affected() == 0 {
            return Err(ApiError(StatusCode::CONFLICT, "thread_settings_unavailable"));
        }
    }
    let sender = state.hub.runner_sender(thread_id).await
        .ok_or(ApiError(StatusCode::CONFLICT, "runner_offline"))?;
    let permit = sender.try_reserve_owned()
        .map_err(|_| ApiError(StatusCode::CONFLICT, "runner_offline"))?;
    let data = PromptData { thread_id, request_id, text: text.to_owned() };
    let sealed = seal_prompt(&state.vault, user_id, &data)?;
    let seq = insert_event(&mut tx, thread_id, "user_prompt", &sealed).await?;
    sqlx::query("UPDATE threads SET last_active_at=now() WHERE id=$1")
        .bind(thread_id).execute(&mut *tx).await.map_err(db_error)?;
    tx.commit().await.map_err(db_error)?;
    let event = BroadcastEvent {
        seq,
        kind: "user_prompt".into(),
        payload: json!({ "request_id": request_id, "text": text }),
    };
    state.hub.publish(thread_id, event).await;
    permit.send(json!({
        "type": "cmd", "thread_id": thread_id,
        "cmd": { "kind": "prompt", "text": text }
    }));
    Ok(None)
}

pub(super) async fn persist_event(
    db: &sqlx::PgPool,
    thread_id: Uuid,
    kind: &str,
    payload: &Value,
) -> Result<i64, ApiError> {
    let mut tx = db.begin().await.map_err(db_error)?;
    lock_thread(&mut tx, thread_id).await?;
    let seq = insert_event(&mut tx, thread_id, kind, payload).await?;
    tx.commit().await.map_err(db_error)?;
    Ok(seq)
}

/// Check whether the thread's runner command channel is connected.
pub async fn thread_ready(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(thread_id): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let owned: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM threads WHERE id = $1 AND user_id = $2)")
            .bind(thread_id)
            .bind(user.id)
            .fetch_one(&state.db)
            .await
            .map_err(db_error)?;
    if !owned {
        return Err(ApiError::NOT_FOUND);
    }
    Ok(Json(json!({ "ready": state.hub.runner_ready(thread_id).await })))
}

/// Live `git.diff` RPC endpoint (`GET /code/api/threads/{id}/diff`).
pub async fn thread_diff(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(thread_id): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let base_branch: Option<String> =
        sqlx::query_scalar("SELECT base_branch FROM threads WHERE id = $1 AND user_id = $2")
            .bind(thread_id)
            .bind(user.id)
            .fetch_optional(&state.db)
            .await
            .map_err(db_error)?;
    let Some(base) = base_branch else {
        return Err(ApiError::NOT_FOUND);
    };
    let data = state
        .hub
        .call_rpc(thread_id, "git.diff", json!({ "base": base }))
        .await?;
    Ok(Json(data))
}
