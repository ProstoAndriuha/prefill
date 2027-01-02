use super::*;

#[derive(Deserialize)]
pub struct ChangePasswordRequest {
    pub(super) current_auth_key: String,
    pub(super) auth_key: String,
    pub(super) kdf: Kdf,
    pub(super) wrapped_account_key: String,
}

#[derive(Deserialize)]
pub struct RotateRecoveryKeyRequest {
    pub(super) current_auth_key: String,
    pub(super) recovery_wrapped_account_key: String,
    pub(super) recovery_auth_key: String,
}

/// Confirm the signed-in user knows their current password.
pub(crate) async fn confirm_password(user: &auth::UserRow, current_auth_key: &str) -> Result<(), ApiError> {
    let key = b64_decode(current_auth_key, 32..=32).ok_or(ApiError(StatusCode::BAD_REQUEST, "invalid_request"))?;
    if auth::argon_matches(key, user.auth_salt.clone(), user.auth_hash.clone()).await? {
        Ok(())
    } else {
        Err(ApiError(StatusCode::UNAUTHORIZED, "invalid_credentials"))
    }
}

pub async fn change_password(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<ChangePasswordRequest>,
) -> Result<Json<Done>, ApiError> {
    let user = auth::session_user(&state, &headers).await?;
    if !state.limits.account.allow(&user.id.to_string()) {
        return Err(ApiError::RATE_LIMITED);
    }
    let bad = |code| ApiError(StatusCode::BAD_REQUEST, code);
    let new_auth_key = b64_decode(&req.auth_key, 32..=32).ok_or(bad("invalid_request"))?;
    let (kdf_salt, ops, mem) = auth::parse_kdf(&req.kdf).ok_or(bad("invalid_kdf"))?;
    let wrapped = auth::parse_wrapped(&req.wrapped_account_key).ok_or(bad("invalid_request"))?;
    confirm_password(&user, &req.current_auth_key).await?;

    let (auth_salt, auth_hash) = auth::new_auth_hash(new_auth_key).await?;
    let keep = auth::cookie_token(&headers).map(token_hash).ok_or(ApiError(StatusCode::UNAUTHORIZED, "unauthorized"))?;

    let mut tx = state.db.begin().await.map_err(auth::db_error)?;
    sqlx::query(
        "UPDATE users SET auth_salt = $2, auth_hash = $3, kdf_salt = $4, kdf_opslimit = $5,
                          kdf_memlimit_kib = $6, wrapped_account_key = $7
         WHERE id = $1",
    )
    .bind(user.id)
    .bind(&auth_salt[..])
    .bind(&auth_hash[..])
    .bind(&kdf_salt)
    .bind(ops)
    .bind(mem)
    .bind(&wrapped)
    .execute(&mut *tx)
    .await
    .map_err(auth::db_error)?;
    // Every other device has to log in again with the new password.
    sqlx::query("DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2")
        .bind(user.id)
        .bind(&keep)
        .execute(&mut *tx)
        .await
        .map_err(auth::db_error)?;
    tx.commit().await.map_err(auth::db_error)?;

    tracing::info!(user = %user.id, "password changed");
    auth::notify(&state, &user.email, "The password for your prefill account was changed");
    Ok(Json(Done { ok: true }))
}

pub async fn rotate_recovery_key(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<RotateRecoveryKeyRequest>,
) -> Result<Json<Done>, ApiError> {
    let user = auth::session_user(&state, &headers).await?;
    if !state.limits.account.allow(&user.id.to_string()) {
        return Err(ApiError::RATE_LIMITED);
    }
    let bad = |code| ApiError(StatusCode::BAD_REQUEST, code);
    let wrapped = auth::parse_wrapped(&req.recovery_wrapped_account_key).ok_or(bad("invalid_request"))?;
    let recovery_auth = b64_decode(&req.recovery_auth_key, 32..=32).ok_or(bad("invalid_request"))?;
    confirm_password(&user, &req.current_auth_key).await?;

    let (salt, hash) = auth::new_auth_hash(recovery_auth).await?;
    sqlx::query(
        "UPDATE users SET recovery_wrapped_account_key = $2, recovery_auth_salt = $3, recovery_auth_hash = $4
         WHERE id = $1",
    )
    .bind(user.id)
    .bind(&wrapped)
    .bind(&salt[..])
    .bind(&hash[..])
    .execute(&state.db)
    .await
    .map_err(auth::db_error)?;

    tracing::info!(user = %user.id, "recovery key replaced");
    auth::notify(&state, &user.email, "The recovery key for your prefill account was replaced");
    Ok(Json(Done { ok: true }))
}

#[derive(Deserialize)]
pub struct DeleteAccountRequest {
    pub(super) current_auth_key: String,
}

/// Delete the account and everything in it, in every product. Asks for the password again,
/// and relies on the foreign keys to remove sessions and pending emails with the user.
pub async fn delete_account(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<DeleteAccountRequest>,
) -> Result<axum::response::Response, ApiError> {
    use axum::response::IntoResponse;
    let user = auth::session_user(&state, &headers).await?;
    if !state.limits.account.allow(&user.id.to_string()) {
        return Err(ApiError::RATE_LIMITED);
    }
    confirm_password(&user, &req.current_auth_key).await?;
    // End the subscription and have every product delete its part first, so nobody is billed
    // for an account that no longer exists and nothing is left behind.
    crate::billing::cancel_for_deletion(&state, user.id).await?;
    crate::internal::purge_everywhere(&state, user.id).await?;
    sqlx::query("DELETE FROM users WHERE id = $1")
        .bind(user.id)
        .execute(&state.db)
        .await
        .map_err(auth::db_error)?;
    tracing::info!(user = %user.id, "account deleted");
    auth::notify(&state, &user.email, "Your prefill account and everything in it, in every prefill app, were deleted");
    let mut res = Json(Done { ok: true }).into_response();
    res.headers_mut().insert(axum::http::header::SET_COOKIE, auth::session_cookie("", 0, state.cookie_secure, &state.cookie_domain));
    res.headers_mut().append(axum::http::header::SET_COOKIE, auth::clear_legacy_cookie(state.cookie_secure));
    Ok(res)
}
