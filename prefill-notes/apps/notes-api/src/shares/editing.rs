use super::*;

pub async fn create(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<CreateRequest>,
) -> Result<Json<ShareOut>, ApiError> {
    let me = auth::me(&state, &headers).await?;
    check_can_write(&state, &me)?;
    if !valid_token(&req.token) || !valid_sealed_key(&req.owner_key) {
        return Err(ApiError(StatusCode::BAD_REQUEST, "invalid_share"));
    }
    let ciphertext = b64_decode(&req.ciphertext, MIN_SHARE_BYTES..=MAX_SHARE_BYTES)
        .ok_or(ApiError(StatusCode::BAD_REQUEST, "invalid_share"))?;
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM records WHERE user_id = $1 AND id = $2 AND NOT deleted)",
    )
    .bind(me.id)
    .bind(req.item_id)
    .fetch_one(&state.db)
    .await
    .map_err(auth::db_error)?;
    if !exists {
        return Err(ApiError(StatusCode::NOT_FOUND, "not_found"));
    }

    let expires_at = req.expires_at.map(deadline).transpose()?;

    let new_size = ciphertext.len() as i64;
    let mut tx = state.db.begin().await.map_err(auth::db_error)?;
    crate::members::lock(&mut tx, me.id).await?;
    let already: Option<Uuid> =
        sqlx::query_scalar("SELECT id FROM shares WHERE owner_id = $1 AND item_id = $2")
            .bind(me.id)
            .bind(req.item_id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(auth::db_error)?;
    if already.is_some() {
        return Err(ApiError(StatusCode::CONFLICT, "share_exists"));
    }
    let reserved = crate::members::reserve(&state, me.id, new_size).await?;
    let inserted = async {
        let row: ShareRow = sqlx::query_as(
            "INSERT INTO shares (token, owner_id, item_id, public, owner_key, ciphertext, expires_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             RETURNING id, item_id, token, public, owner_key, revision,
                       (extract(epoch FROM updated_at) * 1000)::BIGINT AS updated_at,
                       (extract(epoch FROM expires_at) * 1000)::BIGINT AS expires_at",
        )
        .bind(&req.token)
        .bind(me.id)
        .bind(req.item_id)
        .bind(req.public)
        .bind(&req.owner_key)
        .bind(&ciphertext)
        .bind(expires_at)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok::<_, sqlx::Error>(row)
    }
    .await;
    let row = match inserted {
        Ok(row) => row,
        Err(e) => {
            crate::members::give_back(&state, me.id, new_size).await;
            if let sqlx::Error::Database(db) = &e {
                if db.is_unique_violation() {
                    return Err(ApiError(StatusCode::CONFLICT, "share_exists"));
                }
            }
            return Err(auth::db_error(e));
        }
    };
    let _ = reserved;
    Ok(Json(into_out(row, Vec::new())))
}

pub async fn update(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(req): Json<UpdateRequest>,
) -> Result<Json<ShareOut>, ApiError> {
    let me = auth::me(&state, &headers).await?;
    check_can_write(&state, &me)?;
    let new_cipher = match req.ciphertext.as_deref() {
        Some(c) => Some(
            b64_decode(c, MIN_SHARE_BYTES..=MAX_SHARE_BYTES)
                .ok_or(ApiError(StatusCode::BAD_REQUEST, "invalid_share"))?,
        ),
        None => None,
    };
    if let Some(key) = req.owner_key.as_deref() {
        if !valid_sealed_key(key) {
            return Err(ApiError(StatusCode::BAD_REQUEST, "invalid_share"));
        }
    }
    if let Some(token) = req.token.as_deref() {
        if !valid_token(token) {
            return Err(ApiError(StatusCode::BAD_REQUEST, "invalid_share"));
        }
        // A new token changes the AEAD purpose, so the snapshot must be re-encrypted too.
        if new_cipher.is_none() {
            return Err(ApiError(StatusCode::BAD_REQUEST, "invalid_share"));
        }
    }

    let next_expires_at = req.expires_at.flatten().map(deadline).transpose()?;

    let mut tx = state.db.begin().await.map_err(auth::db_error)?;
    crate::members::lock(&mut tx, me.id).await?;
    let old: Option<(i64, String, bool, String, i64)> = sqlx::query_as(
        "SELECT octet_length(ciphertext)::BIGINT, owner_key, public, token, revision FROM shares WHERE id = $1 AND owner_id = $2 FOR UPDATE",
    )
    .bind(id)
    .bind(me.id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(auth::db_error)?;
    let Some((old_size, old_key, old_public, old_token, old_revision)) = old else {
        return Err(ApiError(StatusCode::NOT_FOUND, "share_not_found"));
    };
    check_expected_revision(old_revision, req.expected_revision)?;
    let next_size = new_cipher.as_ref().map_or(old_size, |c| c.len() as i64);
    let delta = next_size - old_size;
    let reserved = crate::members::reserve(&state, me.id, delta).await?;
    let next_public = req.public.unwrap_or(old_public);
    let next_key = req.owner_key.as_deref().unwrap_or(&old_key);
    let next_token = req.token.as_deref().unwrap_or(&old_token);
    let updated = async {
        let row: ShareRow = sqlx::query_as(
            "UPDATE shares SET public = $3, owner_key = $4, token = $5,
                               ciphertext = COALESCE($6, ciphertext),
                               expires_at = CASE WHEN $8 THEN $7 ELSE expires_at END,
                               revision = revision + 1,
                               updated_at = now()
             WHERE id = $1 AND owner_id = $2
             RETURNING id, item_id, token, public, owner_key, revision,
                       (extract(epoch FROM updated_at) * 1000)::BIGINT AS updated_at,
                       (extract(epoch FROM expires_at) * 1000)::BIGINT AS expires_at",
        )
        .bind(id)
        .bind(me.id)
        .bind(next_public)
        .bind(next_key)
        .bind(next_token)
        .bind(new_cipher.as_deref())
        .bind(next_expires_at)
        .bind(req.expires_at.is_some())
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok::<_, sqlx::Error>(row)
    }
    .await;
    let row = match updated {
        Ok(row) => row,
        Err(e) => {
            if delta > 0 {
                crate::members::give_back(&state, me.id, delta).await;
            }
            if let sqlx::Error::Database(db) = &e {
                if db.is_unique_violation() {
                    return Err(ApiError(StatusCode::CONFLICT, "share_token_taken"));
                }
            }
            return Err(auth::db_error(e));
        }
    };
    if delta < 0 {
        crate::members::give_back(&state, me.id, -delta).await;
    }
    let _ = reserved;
    let grants = grants_for(&state.db, id).await?;
    Ok(Json(into_out(row, grants)))
}

pub async fn delete(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Json<Done>, ApiError> {
    let me = auth::me(&state, &headers).await?;
    let size: Option<i64> = sqlx::query_scalar(
        "DELETE FROM shares WHERE id = $1 AND owner_id = $2 RETURNING octet_length(ciphertext)::BIGINT",
    )
    .bind(id)
    .bind(me.id)
    .fetch_optional(&state.db)
    .await
    .map_err(auth::db_error)?;
    if let Some(size) = size {
        crate::members::give_back(&state, me.id, size).await;
    }
    Ok(Json(Done { ok: true }))
}
