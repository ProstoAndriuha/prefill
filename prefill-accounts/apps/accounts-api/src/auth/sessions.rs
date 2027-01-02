use super::*;

pub(crate) async fn start_session(db: &PgPool, user_id: Uuid, device: &str) -> Result<String, sqlx::Error> {
    let token = b64_encode(&random_bytes::<32>());
    sqlx::query("DELETE FROM sessions WHERE expires_at < now()").execute(db).await?;
    sqlx::query("INSERT INTO sessions (token_hash, user_id, expires_at, device) VALUES ($1, $2, $3, $4)")
        .bind(token_hash(&token))
        .bind(user_id)
        .bind(Utc::now() + Duration::days(SESSION_DAYS))
        .bind(device)
        .execute(db)
        .await?;
    Ok(token)
}

pub(crate) async fn session_user(state: &AppState, headers: &HeaderMap) -> Result<UserRow, ApiError> {
    let Some(token) = cookie_token(headers) else { return Err(ApiError(StatusCode::UNAUTHORIZED, "unauthorized")) };
    user_for_token(state, token).await
}

/// The user a session token belongs to, while the session is live.
pub(crate) async fn user_for_token(state: &AppState, token: &str) -> Result<UserRow, ApiError> {
    let unauthorized = ApiError(StatusCode::UNAUTHORIZED, "unauthorized");
    // Note when a device was last used, at most every few minutes so reads stay reads.
    let _ = sqlx::query("UPDATE sessions SET last_seen_at = now() WHERE token_hash = $1 AND last_seen_at < now() - interval '5 minutes'")
        .bind(token_hash(token))
        .execute(&state.db)
        .await;
    let user = sqlx::query_as::<_, UserRow>(select_user!(
        "u.id = (SELECT user_id FROM sessions WHERE token_hash = $1 AND expires_at > now())"
    ))
    .bind(token_hash(token))
    .fetch_optional(&state.db)
    .await
    .map_err(|e| {
        tracing::error!(error = %e, "session lookup failed");
        ApiError::SERVER
    })?
    .ok_or(unauthorized)
    .inspect(|u| crate::observe::identify(u.id))?;
    crate::activity::record(&state.db, user.id, "").await;
    Ok(user)
}

pub(crate) fn with_session(token: &str, state: &AppState, status: StatusCode, me: Me) -> Response {
    let mut res = (status, Json(me)).into_response();
    res.headers_mut()
        .insert(header::SET_COOKIE, session_cookie(token, SESSION_DAYS * 86_400, state.cookie_secure, &state.cookie_domain));
    res
}
