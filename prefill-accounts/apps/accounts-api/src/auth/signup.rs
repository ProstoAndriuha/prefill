use super::*;

// ── handlers ────────────────────────────────────────────────────────────

pub async fn prelogin(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(req): Json<PreloginRequest>,
) -> Result<Json<Kdf>, ApiError> {
    let ip = client_ip(&headers, peer, state.trust_proxy).to_string();
    if !state.limits.prelogin.allow(&ip) {
        return Err(ApiError::RATE_LIMITED);
    }
    let Some(email) = normalize_email(&req.email) else {
        return Err(ApiError(StatusCode::BAD_REQUEST, "invalid_email"));
    };
    let row: Option<(Vec<u8>, i32, i32)> =
        sqlx::query_as("SELECT kdf_salt, kdf_opslimit, kdf_memlimit_kib FROM users WHERE email = $1")
            .bind(&email)
            .fetch_optional(&state.db)
            .await
            .map_err(|e| {
                tracing::error!(error = %e, "prelogin lookup failed");
                ApiError::SERVER
            })?;
    let kdf = match row {
        Some((salt, ops, mem)) => Kdf { salt: b64_encode(&salt), opslimit: ops as u32, memlimit_kib: mem as u32 },
        None => Kdf {
            salt: b64_encode(&fake_kdf_salt(&state.secret, &email)),
            opslimit: DEFAULT_OPS,
            memlimit_kib: DEFAULT_MEM_KIB,
        },
    };
    Ok(Json(kdf))
}

pub async fn signup(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(req): Json<SignupRequest>,
) -> Result<Response, ApiError> {
    let ip = client_ip(&headers, peer, state.trust_proxy).to_string();
    if !state.limits.signup.allow(&ip) {
        return Err(ApiError::RATE_LIMITED);
    }
    let bad = |code| ApiError(StatusCode::BAD_REQUEST, code);
    let email = normalize_email(&req.email).ok_or(bad("invalid_email"))?;
    let auth_key = b64_decode(&req.auth_key, 32..=32).ok_or(bad("invalid_request"))?;
    let kdf_salt = b64_decode(&req.kdf.salt, 16..=16).ok_or(bad("invalid_request"))?;
    if !valid_kdf(req.kdf.opslimit, req.kdf.memlimit_kib) {
        return Err(bad("invalid_kdf"));
    }
    let wrapped = |s: &str| b64_decode(s, WRAPPED_KEY_LEN..=WRAPPED_KEY_LEN).ok_or(bad("invalid_request"));
    let wrapped_account_key = wrapped(&req.keys.wrapped_account_key)?;
    let recovery_wrapped_account_key = wrapped(&req.keys.recovery_wrapped_account_key)?;
    let wrapped_private_key = wrapped(&req.keys.wrapped_private_key)?;
    let public_key = b64_decode(&req.keys.public_key, 32..=32).ok_or(bad("invalid_request"))?;
    let recovery_auth = b64_decode(&req.keys.recovery_auth_key, 32..=32).ok_or(bad("invalid_request"))?;

    let (auth_salt, auth_hash) = new_auth_hash(auth_key).await?;
    let (recovery_salt, recovery_hash) = new_auth_hash(recovery_auth).await?;

    let id = Uuid::new_v4();
    let inserted = sqlx::query(
        "INSERT INTO users (id, email, auth_salt, auth_hash, kdf_salt, kdf_opslimit, kdf_memlimit_kib,
                            wrapped_account_key, recovery_wrapped_account_key, public_key, wrapped_private_key,
                            email_verified_at, recovery_auth_salt, recovery_auth_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)",
    )
    .bind(id)
    .bind(&email)
    .bind(&auth_salt[..])
    .bind(&auth_hash[..])
    .bind(&kdf_salt)
    .bind(req.kdf.opslimit as i32)
    .bind(req.kdf.memlimit_kib as i32)
    .bind(&wrapped_account_key)
    .bind(&recovery_wrapped_account_key)
    .bind(&public_key)
    .bind(&wrapped_private_key)
    .bind((!state.require_verification).then(Utc::now))
    .bind(&recovery_salt[..])
    .bind(&recovery_hash[..])
    .execute(&state.db)
    .await;
    match inserted {
        Ok(_) => {}
        Err(e) if e.as_database_error().is_some_and(|d| d.is_unique_violation()) => {
            return Err(ApiError(StatusCode::CONFLICT, "email_taken"));
        }
        Err(e) => {
            tracing::error!(error = %e, "signup insert failed");
            return Err(ApiError::SERVER);
        }
    }

    let token = start_session(&state.db, id, &crate::util::device_label(&headers)).await.map_err(|e| {
        tracing::error!(error = %e, "session insert failed");
        ApiError::SERVER
    })?;
    if state.require_verification {
        // A failure here isn't fatal: the account exists and they can ask for another email.
        if let Err(e) = send_verification(&state, crate::internal::app_url(&state, &headers), id, &email).await {
            tracing::error!(user = %id, error = ?e, "verification email failed");
        }
    }
    let user = sqlx::query_as::<_, UserRow>(select_user!("u.id = $1"))
        .bind(id)
        .fetch_one(&state.db)
        .await
        .map_err(|e| {
            tracing::error!(error = %e, "signup reload failed");
            ApiError::SERVER
        })?;
    tracing::info!(user = %id, "account created");
    Ok(with_session(&token, &state, StatusCode::CREATED, user.into()))
}

pub async fn login(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(req): Json<LoginRequest>,
) -> Result<Response, ApiError> {
    let ip = client_ip(&headers, peer, state.trust_proxy).to_string();
    let invalid = ApiError(StatusCode::UNAUTHORIZED, "invalid_credentials");
    let email = normalize_email(&req.email).ok_or(ApiError(StatusCode::BAD_REQUEST, "invalid_email"))?;
    if !state.limits.login_ip.allow(&ip) || !state.limits.login_email.allow(&email) {
        return Err(ApiError::RATE_LIMITED);
    }
    let auth_key = b64_decode(&req.auth_key, 32..=32).ok_or(ApiError(StatusCode::BAD_REQUEST, "invalid_request"))?;

    let user = sqlx::query_as::<_, UserRow>(select_user!("u.email = $1"))
        .bind(&email)
        .fetch_optional(&state.db)
        .await
        .map_err(|e| {
            tracing::error!(error = %e, "login lookup failed");
            ApiError::SERVER
        })?;

    // Unknown emails still pay for one Argon2 run, so timing doesn't tell
    // an attacker which emails have accounts.
    let (salt, expected) = match &user {
        Some(u) => (u.auth_salt.clone(), u.auth_hash.clone()),
        None => (state.dummy_auth.0.to_vec(), state.dummy_auth.1.to_vec()),
    };
    let actual = tokio::task::spawn_blocking(move || hash_auth_key(&auth_key, &salt))
        .await
        .ok()
        .flatten()
        .ok_or(ApiError::SERVER)?;
    let matches = ct_eq(&actual, &expected);
    let Some(user) = user.filter(|_| matches) else { return Err(invalid) };

    let token = start_session(&state.db, user.id, &crate::util::device_label(&headers)).await.map_err(|e| {
        tracing::error!(error = %e, "session insert failed");
        ApiError::SERVER
    })?;
    tracing::info!(user = %user.id, "login");
    Ok(with_session(&token, &state, StatusCode::OK, user.into()))
}

pub async fn me(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Me>, ApiError> {
    let user = session_user(&state, &headers).await?;
    // Every app asks this on opening, on its own address, which says which app is in use.
    if let Some(app) = crate::activity::app_of(&state, &headers) {
        crate::activity::record(&state.db, user.id, app).await;
    }
    Ok(Json(user.into()))
}

pub async fn logout(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Some(token) = cookie_token(&headers) {
        if let Err(e) = sqlx::query("DELETE FROM sessions WHERE token_hash = $1")
            .bind(token_hash(token))
            .execute(&state.db)
            .await
        {
            tracing::error!(error = %e, "logout failed");
        }
    }
    let mut res = Json(Done { ok: true }).into_response();
    res.headers_mut().insert(header::SET_COOKIE, session_cookie("", 0, state.cookie_secure, &state.cookie_domain));
    res.headers_mut().append(header::SET_COOKIE, clear_legacy_cookie(state.cookie_secure));
    res
}
