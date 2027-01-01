use super::*;

// ── changing the email address

#[derive(Deserialize)]
pub struct ChangeEmailRequest {
    pub(super) current_auth_key: String,
    pub(super) new_email: String,
}

#[derive(Deserialize)]
pub struct TokenRequest {
    pub(super) token: String,
}

pub(super) const EMAIL_CHANGE_HOURS: i64 = 24;

/// Ask to change the address. The new one has to prove it is theirs by opening a link, so a typo
/// or someone else's address can never take the account over; until then nothing changes. Asks for
/// the password again, and tells the old address.
pub async fn start_email_change(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<ChangeEmailRequest>,
) -> Result<Json<Done>, ApiError> {
    let user = auth::session_user(&state, &headers).await?;
    if !state.limits.account.allow(&user.id.to_string()) {
        return Err(ApiError::RATE_LIMITED);
    }
    let new = normalize_email(&req.new_email).ok_or(ApiError(StatusCode::BAD_REQUEST, "invalid_email"))?;
    if new == user.email {
        return Err(ApiError(StatusCode::BAD_REQUEST, "same_email"));
    }
    confirm_password(&user, &req.current_auth_key).await?;
    let taken: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM users WHERE email = $1)")
        .bind(&new)
        .fetch_one(&state.db)
        .await
        .map_err(auth::db_error)?;
    if taken {
        return Err(ApiError(StatusCode::CONFLICT, "email_taken"));
    }

    // Self-hosted without mail: there is no way to prove the address, so the password is the proof.
    if !state.require_verification {
        apply_email_change(&state, user.id, &new).await?;
        auth::notify(&state, &user.email, &format!("The email address for your prefill account was changed to {new}"));
        return Ok(Json(Done { ok: true }));
    }

    let token = b64_encode(&crate::auth::random_bytes::<32>());
    sqlx::query(
        "INSERT INTO email_changes (user_id, new_email, token_hash, expires_at) VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id) DO UPDATE SET new_email = $2, token_hash = $3, expires_at = $4",
    )
    .bind(user.id)
    .bind(&new)
    .bind(token_hash(&token))
    .bind(Utc::now() + Duration::hours(EMAIL_CHANGE_HOURS))
    .execute(&state.db)
    .await
    .map_err(auth::db_error)?;

    // The token travels in the fragment, so it never reaches a server log or a Referer header.
    let link = format!("{}/confirm-email#token={token}", crate::internal::app_url(&state, &headers));
    let (mail, to) = (state.mail.clone(), new.clone());
    prefill_service_config::spawn(async move {
        if let Err(e) = mail.send_change(&to, &link).await {
            tracing::error!(error = ?e, "sending email-change confirmation failed");
        }
    });
    auth::notify(&state, &user.email, &format!("A change of your prefill email address to {new} was requested. It only happens if that address confirms it"));
    tracing::info!(user = %user.id, "email change requested");
    Ok(Json(Done { ok: true }))
}

pub(super) async fn apply_email_change(state: &AppState, user: Uuid, new: &str) -> Result<(), ApiError> {
    sqlx::query("UPDATE users SET email = $2, email_verified_at = COALESCE(email_verified_at, now()) WHERE id = $1")
        .bind(user)
        .bind(new)
        .execute(&state.db)
        .await
        .map_err(|e| match e.as_database_error() {
            Some(d) if d.is_unique_violation() => ApiError(StatusCode::CONFLICT, "email_taken"),
            _ => auth::db_error(e),
        })?;
    Ok(())
}

/// The link from the email. Works without a session, so it can be opened on any device.
pub async fn confirm_email_change(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(req): Json<TokenRequest>,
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
    // Single use: consumed here whether or not the change then goes through.
    let row: Option<(Uuid, String)> =
        sqlx::query_as("DELETE FROM email_changes WHERE token_hash = $1 AND expires_at > now() RETURNING user_id, new_email")
            .bind(token_hash(token))
            .fetch_optional(&state.db)
            .await
            .map_err(auth::db_error)?;
    let Some((user_id, new)) = row else { return Err(invalid) };
    let old: String = sqlx::query_scalar("SELECT email FROM users WHERE id = $1")
        .bind(user_id)
        .fetch_one(&state.db)
        .await
        .map_err(auth::db_error)?;
    apply_email_change(&state, user_id, &new).await?;
    tracing::info!(user = %user_id, "email changed");
    auth::notify(&state, &old, &format!("The email address for your prefill account was changed to {new}"));
    Ok(Json(Done { ok: true }))
}

/// Resolve an exact email to the account id and public sharing key, for a signed-in owner
/// adding someone to a share. Never returns the email or any private material.
#[derive(Deserialize)]
pub struct LookupRequest {
    pub(super) email: String,
}

#[derive(Serialize)]
pub struct LookupResponse {
    pub(super) id: Uuid,
    pub(super) public_key: String,
}

pub async fn lookup(State(state): State<AppState>, headers: HeaderMap, Json(req): Json<LookupRequest>) -> Result<Json<LookupResponse>, ApiError> {
    let user = auth::session_user(&state, &headers).await?;
    if user.email_verified_at.is_none() {
        return Err(ApiError(StatusCode::FORBIDDEN, "email_unverified"));
    }
    if !state.limits.lookup.allow(&user.id.to_string()) {
        return Err(ApiError::RATE_LIMITED);
    }
    let email = normalize_email(&req.email).ok_or(ApiError(StatusCode::BAD_REQUEST, "invalid_email"))?;
    let row: Option<(Uuid, Vec<u8>)> = sqlx::query_as("SELECT id, public_key FROM users WHERE email = $1")
        .bind(&email)
        .fetch_optional(&state.db)
        .await
        .map_err(auth::db_error)?;
    let Some((id, public_key)) = row else {
        return Err(ApiError(StatusCode::NOT_FOUND, "account_not_found"));
    };
    Ok(Json(LookupResponse { id, public_key: b64_encode(&public_key) }))
}
