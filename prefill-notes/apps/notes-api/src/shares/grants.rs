use super::*;

#[derive(Deserialize)]
pub struct GrantRequest {
    pub(super) email: String,
    pub(super) wrapped_key: String,
}

pub async fn add_grant(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((id, user_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<GrantRequest>,
) -> Result<Json<GrantOut>, ApiError> {
    let me = auth::me(&state, &headers).await?;
    check_can_write(&state, &me)?;
    if user_id == me.id {
        return Err(ApiError(StatusCode::BAD_REQUEST, "invalid_grant"));
    }
    let email =
        normalize_email(&req.email).ok_or(ApiError(StatusCode::BAD_REQUEST, "invalid_grant"))?;
    if !valid_sealed_key(&req.wrapped_key) {
        return Err(ApiError(StatusCode::BAD_REQUEST, "invalid_grant"));
    }
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM shares WHERE id = $1 AND owner_id = $2)")
            .bind(id)
            .bind(me.id)
            .fetch_one(&state.db)
            .await
            .map_err(auth::db_error)?;
    if !exists {
        return Err(ApiError(StatusCode::NOT_FOUND, "share_not_found"));
    }
    let created_at: i64 = sqlx::query_scalar(
        "INSERT INTO share_grants (share_id, user_id, email, wrapped_key) VALUES ($1, $2, $3, $4)
         ON CONFLICT (share_id, user_id) DO UPDATE SET email = EXCLUDED.email, wrapped_key = EXCLUDED.wrapped_key
         RETURNING (extract(epoch FROM created_at) * 1000)::BIGINT",
    )
    .bind(id)
    .bind(user_id)
    .bind(&email)
    .bind(&req.wrapped_key)
    .fetch_one(&state.db)
    .await
    .map_err(auth::db_error)?;
    Ok(Json(GrantOut {
        user_id,
        email,
        created_at,
    }))
}

pub async fn remove_grant(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((id, user_id)): Path<(Uuid, Uuid)>,
) -> Result<Json<Done>, ApiError> {
    let me = auth::me(&state, &headers).await?;
    sqlx::query("DELETE FROM share_grants USING shares WHERE share_grants.share_id = shares.id AND shares.id = $1 AND shares.owner_id = $2 AND share_grants.user_id = $3")
        .bind(id)
        .bind(me.id)
        .bind(user_id)
        .execute(&state.db)
        .await
        .map_err(auth::db_error)?;
    Ok(Json(Done { ok: true }))
}

#[derive(Serialize)]
pub struct SharedOut {
    pub(super) public: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) ciphertext: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) wrapped_key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) owner: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) item_id: Option<Uuid>,
}

/// Read a share by its token. Public shares need no session; private shares require the
/// signed-in recipient to have a grant, which includes the share key sealed to them.
pub async fn shared(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(token): Path<String>,
) -> Result<Json<SharedOut>, ApiError> {
    let row: Option<(Uuid, Uuid, Uuid, bool, Option<DateTime<Utc>>)> = sqlx::query_as(
        "SELECT id, owner_id, item_id, public, expires_at FROM shares WHERE token = $1",
    )
    .bind(&token)
    .fetch_optional(&state.db)
    .await
    .map_err(auth::db_error)?;
    let Some((id, owner_id, item_id, public, expires_at)) = row else {
        return Err(ApiError(StatusCode::NOT_FOUND, "share_not_found"));
    };

    // Check if share has expired
    if let Some(expiry) = expires_at {
        if expiry <= Utc::now() {
            return Err(ApiError(StatusCode::NOT_FOUND, "share_not_found"));
        }
    }

    if public {
        let ciphertext: Vec<u8> = sqlx::query_scalar("SELECT ciphertext FROM shares WHERE id = $1")
            .bind(id)
            .fetch_one(&state.db)
            .await
            .map_err(auth::db_error)?;
        return Ok(Json(SharedOut {
            public: true,
            ciphertext: Some(b64_encode(&ciphertext)),
            wrapped_key: None,
            owner: None,
            item_id: None,
        }));
    }
    let session = match state.accounts.session(&headers).await {
        Ok(s) => s,
        Err(AccountError::Unauthorized) => {
            return Err(ApiError(StatusCode::UNAUTHORIZED, "sign_in_required"))
        }
        Err(e) => return Err(ApiError(e.status(), e.code())),
    };
    if session.id == owner_id {
        return Ok(Json(SharedOut {
            public: false,
            ciphertext: None,
            wrapped_key: None,
            owner: Some(true),
            item_id: Some(item_id),
        }));
    }
    let wrapped: Option<String> = sqlx::query_scalar(
        "SELECT wrapped_key FROM share_grants WHERE share_id = $1 AND user_id = $2",
    )
    .bind(id)
    .bind(session.id)
    .fetch_optional(&state.db)
    .await
    .map_err(auth::db_error)?;
    let Some(wrapped_key) = wrapped else {
        return Err(ApiError(StatusCode::FORBIDDEN, "not_shared"));
    };
    let ciphertext: Vec<u8> = sqlx::query_scalar("SELECT ciphertext FROM shares WHERE id = $1")
        .bind(id)
        .fetch_one(&state.db)
        .await
        .map_err(auth::db_error)?;
    Ok(Json(SharedOut {
        public: false,
        ciphertext: Some(b64_encode(&ciphertext)),
        wrapped_key: Some(wrapped_key),
        owner: Some(false),
        item_id: None,
    }))
}
