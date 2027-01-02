use super::*;

/// Issue a fresh verification link (older ones stop working) and email it.
/// The email goes out in the background so a slow SMTP server can't stall the request.
pub(super) async fn send_verification(state: &AppState, app_url: &str, user_id: Uuid, email: &str) -> Result<(), ApiError> {
    let token = b64_encode(&random_bytes::<32>());
    let mut tx = state.db.begin().await.map_err(db_error)?;
    sqlx::query("DELETE FROM email_verifications WHERE user_id = $1 OR expires_at < now()")
        .bind(user_id)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    sqlx::query("INSERT INTO email_verifications (token_hash, user_id, expires_at) VALUES ($1, $2, $3)")
        .bind(token_hash(&token))
        .bind(user_id)
        .bind(Utc::now() + Duration::hours(VERIFY_HOURS))
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    tx.commit().await.map_err(db_error)?;

    // The token travels in the fragment, so it never reaches a server log or a Referer header.
    let link = format!("{app_url}/verify#token={token}");
    let (mail, to) = (state.mail.clone(), email.to_owned());
    prefill_service_config::spawn(async move {
        if let Err(e) = mail.send_verification(&to, &link).await {
            tracing::error!(error = ?e, "sending verification email failed");
        }
    });
    Ok(())
}

pub(crate) fn db_error(e: sqlx::Error) -> ApiError {
    tracing::error!(error = %e, "database error");
    ApiError::SERVER
}

pub async fn verify_email(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(req): Json<VerifyRequest>,
) -> Result<Json<Done>, ApiError> {
    let ip = client_ip(&headers, peer, state.trust_proxy).to_string();
    if !state.limits.verify.allow(&ip) {
        return Err(ApiError::RATE_LIMITED);
    }
    let invalid = ApiError(StatusCode::BAD_REQUEST, "invalid_token");
    let token = req.token.trim();
    if token.is_empty() || token.len() > 128 {
        return Err(invalid);
    }
    let mut tx = state.db.begin().await.map_err(db_error)?;
    // Single use: the token is consumed even if the account is already verified.
    let user_id: Option<Uuid> =
        sqlx::query_scalar("DELETE FROM email_verifications WHERE token_hash = $1 AND expires_at > now() RETURNING user_id")
            .bind(token_hash(token))
            .fetch_optional(&mut *tx)
            .await
            .map_err(db_error)?;
    let Some(user_id) = user_id else { return Err(invalid) };
    let first_verification: Option<String> = sqlx::query_scalar(
        "UPDATE users SET email_verified_at = now() WHERE id = $1 AND email_verified_at IS NULL RETURNING email",
    )
        .bind(user_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(db_error)?;
    sqlx::query("DELETE FROM email_verifications WHERE user_id = $1")
        .bind(user_id)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    tx.commit().await.map_err(db_error)?;
    if let Some(to) = first_verification {
        let mail = state.mail.clone();
        prefill_service_config::spawn(async move {
            if let Err(e) = mail.welcome(&to).await {
                tracing::error!(error = ?e, "sending welcome email failed");
            }
        });
    }
    tracing::info!(user = %user_id, "email verified");
    Ok(Json(Done { ok: true }))
}

pub async fn resend_verification(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Done>, ApiError> {
    let user = session_user(&state, &headers).await?;
    if user.email_verified_at.is_some() || !state.require_verification {
        return Ok(Json(Done { ok: true }));
    }
    if !state.limits.resend.allow(&user.id.to_string()) {
        return Err(ApiError::RATE_LIMITED);
    }
    send_verification(&state, crate::internal::app_url(&state, &headers), user.id, &user.email).await?;
    Ok(Json(Done { ok: true }))
}

/// Remove accounts that never verified their address. Their keys were never
/// used for anything: unverified accounts can't store data.
pub async fn delete_stale_unverified(db: &PgPool) -> Result<u64, sqlx::Error> {
    sqlx::query("DELETE FROM users WHERE email_verified_at IS NULL AND created_at < now() - interval '7 days'")
        .execute(db)
        .await
        .map(|r| r.rows_affected())
}
