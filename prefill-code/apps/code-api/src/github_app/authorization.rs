use super::*;

#[derive(Deserialize)]
pub struct Callback {
    pub(super) code: Option<String>,
    pub(super) state: Option<String>,
}

#[derive(Deserialize, Serialize)]
pub(super) struct Tokens {
    pub(super) access_token: String,
    pub(super) refresh_token: Option<String>,
    pub(super) expires_in: Option<i64>,
}

pub(super) async fn exchange(state: &AppState, fields: Value) -> Result<Tokens, ApiError> {
    let app = state.github_app.as_ref().ok_or(ApiError::SERVER)?;
    let mut body = fields;
    body["client_id"] = json!(app.client_id);
    body["client_secret"] = json!(app.client_secret);
    let response = state
        .http
        .post("https://github.com/login/oauth/access_token")
        .timeout(std::time::Duration::from_secs(15))
        .header("Accept", "application/json")
        .json(&body)
        .send()
        .await
        .map_err(|_| upstream())?
        .error_for_status()
        .map_err(|_| upstream())?;
    let token: Tokens = response.json().await.map_err(|_| upstream())?;
    if token.access_token.is_empty() {
        return Err(upstream());
    }
    Ok(token)
}

pub(super) async fn store(
    state: &AppState,
    user: Uuid,
    token: &Tokens,
    conn: &mut sqlx::PgConnection,
) -> Result<(), ApiError> {
    let bytes = serde_json::to_vec(token).map_err(|_| ApiError::SERVER)?;
    let (ct, nonce) = state.vault.encrypt(user, &bytes)?;
    let expires = token
        .expires_in
        .filter(|s| *s > 0 && *s < 31_536_000)
        .map(|s| Utc::now() + chrono::Duration::seconds(s));
    sqlx::query(
        "INSERT INTO github_user_tokens(user_id,ciphertext,nonce,expires_at) VALUES($1,$2,$3,$4)
        ON CONFLICT(user_id) DO UPDATE SET ciphertext=EXCLUDED.ciphertext,nonce=EXCLUDED.nonce,
        expires_at=EXCLUDED.expires_at,updated_at=now()",
    )
    .bind(user)
    .bind(ct)
    .bind(nonce)
    .bind(expires)
    .execute(conn)
    .await
    .map_err(db_error)?;
    Ok(())
}

pub async fn callback(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<Callback>,
) -> Result<Redirect, ApiError> {
    let signed_in = session_user(&state, &headers).await?;
    let code = q
        .code
        .filter(|s| !s.is_empty())
        .ok_or(ApiError::BAD_REQUEST)?;
    let nonce = q
        .state
        .filter(|s| s.len() == 64)
        .ok_or(ApiError::BAD_REQUEST)?;
    // Consume the state before exchanging the code, preventing replay.
    let user: Option<Uuid> = sqlx::query_scalar("DELETE FROM github_oauth_states WHERE state_hash=$1 AND user_id=$2 AND expires_at>now() RETURNING user_id")
        .bind(hash(&nonce)).bind(signed_in.id).fetch_optional(&state.db).await.map_err(db_error)?;
    let user = user.ok_or(ApiError::BAD_REQUEST)?;
    let token = exchange(&state, json!({"code":code})).await?;
    let mut conn = state.db.acquire().await.map_err(db_error)?;
    store(&state, user, &token, &mut conn).await?;
    drop(conn);
    if accessible(&state, user)
        .await?
        .is_some_and(|repos| repos.is_empty())
    {
        return Ok(Redirect::to(
            &state
                .github_app
                .as_ref()
                .ok_or(ApiError::SERVER)?
                .install_url(),
        ));
    }
    Ok(Redirect::to(&format!(
        "{}/",
        state.public_origin.trim_end_matches('/')
    )))
}

/// Refresh under a row lock so concurrent requests cannot reuse a rotating refresh token.
pub async fn token(state: &AppState, user: Uuid) -> Result<Option<String>, ApiError> {
    if state.github_app.is_none() {
        return Ok(None);
    }
    let mut tx = state.db.begin().await.map_err(db_error)?;
    let row: Option<(Vec<u8>, Vec<u8>, Option<DateTime<Utc>>)> = sqlx::query_as(
        "SELECT ciphertext,nonce,expires_at FROM github_user_tokens WHERE user_id=$1 FOR UPDATE",
    )
    .bind(user)
    .fetch_optional(&mut *tx)
    .await
    .map_err(db_error)?;
    let Some((ct, nonce, expires)) = row else {
        return Ok(None);
    };
    let bytes = state.vault.decrypt(user, &ct, &nonce)?;
    let mut token: Tokens = serde_json::from_slice(&bytes).map_err(|_| ApiError::SERVER)?;
    if expires.is_some_and(|t| t <= Utc::now() + chrono::Duration::seconds(60)) {
        let refresh = token.refresh_token.as_ref().ok_or(ApiError(
            StatusCode::UNAUTHORIZED,
            "github_reconnect_required",
        ))?;
        token = exchange(
            state,
            json!({"grant_type":"refresh_token","refresh_token":refresh}),
        )
        .await?;
        store(state, user, &token, &mut tx).await?;
    }
    tx.commit().await.map_err(db_error)?;
    Ok(Some(token.access_token))
}
