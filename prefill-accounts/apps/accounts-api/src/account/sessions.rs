use super::*;

// ── signed-in devices

#[derive(Serialize)]
pub struct SessionInfo {
    pub(super) id: Uuid,
    pub(super) device: String,
    pub(super) created_at: String,
    pub(super) last_seen_at: String,
    /// The device making this request.
    pub(super) current: bool,
}

pub async fn list_sessions(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Vec<SessionInfo>>, ApiError> {
    let user = auth::session_user(&state, &headers).await?;
    let mine = auth::cookie_token(&headers).map(token_hash);
    let rows = sqlx::query_as::<_, (Uuid, String, DateTime<Utc>, DateTime<Utc>, Vec<u8>)>(
        "SELECT id, device, created_at, last_seen_at, token_hash FROM sessions
         WHERE user_id = $1 AND expires_at > now() ORDER BY last_seen_at DESC",
    )
    .bind(user.id)
    .fetch_all(&state.db)
    .await
    .map_err(auth::db_error)?;
    Ok(Json(
        rows.into_iter()
            .map(|(id, device, created, seen, hash)| SessionInfo {
                id,
                device,
                created_at: created.to_rfc3339(),
                last_seen_at: seen.to_rfc3339(),
                current: mine.as_deref() == Some(hash.as_slice()),
            })
            .collect(),
    ))
}

/// Sign one device out. Only the owner's own sessions can be named.
pub async fn revoke_session(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Done>, ApiError> {
    let user = auth::session_user(&state, &headers).await?;
    sqlx::query("DELETE FROM sessions WHERE id = $1 AND user_id = $2")
        .bind(id)
        .bind(user.id)
        .execute(&state.db)
        .await
        .map_err(auth::db_error)?;
    Ok(Json(Done { ok: true }))
}

/// Sign out everywhere except here.
pub async fn revoke_other_sessions(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Done>, ApiError> {
    let user = auth::session_user(&state, &headers).await?;
    let keep = auth::cookie_token(&headers).map(token_hash).ok_or(ApiError(StatusCode::UNAUTHORIZED, "unauthorized"))?;
    sqlx::query("DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2")
        .bind(user.id)
        .bind(&keep)
        .execute(&state.db)
        .await
        .map_err(auth::db_error)?;
    tracing::info!(user = %user.id, "other sessions signed out");
    Ok(Json(Done { ok: true }))
}
