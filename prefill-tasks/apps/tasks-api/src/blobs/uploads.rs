use super::*;

/// Most ciphertext one file may be (a 100 MiB file plus its per-chunk overhead).
pub const MAX_BLOB_BYTES: i64 = 104 * 1024 * 1024;

/// An upload that is not confirmed within this long is thrown away.
pub(super) const PENDING_MINUTES: i32 = 60;

pub(super) const NOT_CONFIGURED: ApiError = ApiError(StatusCode::SERVICE_UNAVAILABLE, "storage_unavailable");

pub(super) fn key(user: Uuid, id: Uuid) -> String {
    format!("{user}/{id}")
}

pub(super) fn store(state: &AppState) -> Result<&ObjectStore, ApiError> {
    state.store.as_deref().ok_or(NOT_CONFIGURED)
}

pub(super) fn storage_error(e: anyhow::Error) -> ApiError {
    tracing::error!(error = %e, "object storage call failed");
    ApiError(StatusCode::BAD_GATEWAY, "storage_error")
}

#[derive(Serialize)]
pub struct Info {
    pub(super) enabled: bool,
    pub(super) max_bytes: i64,
}

pub async fn info(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Info>, ApiError> {
    accounts::session_user(&state, &headers).await?;
    Ok(Json(Info { enabled: state.store.is_some(), max_bytes: MAX_BLOB_BYTES }))
}

#[derive(Deserialize)]
pub struct Reserve {
    pub(super) id: Uuid,
    pub(super) size: i64,
}

#[derive(Serialize)]
pub struct UrlOut {
    pub(super) url: String,
}

/// Reserve room for a file and get a URL to upload it to.
pub async fn reserve(State(state): State<AppState>, headers: HeaderMap, Json(req): Json<Reserve>) -> Result<Json<UrlOut>, ApiError> {
    let user = accounts::session_user(&state, &headers).await?;
    check_can_write(&state, &user)?;
    let store = store(&state)?;
    if req.size < 1 || req.size > MAX_BLOB_BYTES {
        return Err(ApiError(StatusCode::BAD_REQUEST, "invalid_blob"));
    }
    let mut tx = state.db.begin().await.map_err(db_error)?;
    usage::lock_user(&mut tx, user.id).await?;
    let old: Option<(i64, bool)> = sqlx::query_as("SELECT size, committed FROM blobs WHERE user_id = $1 AND id = $2 FOR UPDATE")
        .bind(user.id)
        .bind(req.id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(db_error)?;
    let old_size = match old {
        Some((_, true)) => return Err(ApiError(StatusCode::CONFLICT, "blob_exists")),
        Some((size, false)) => size,
        None => 0,
    };
    let delta = req.size - old_size;
    // The file counts against the plan from the moment it is reserved.
    usage::reserve(&state, user.id, delta).await?;
    let written = async {
        sqlx::query(
            "INSERT INTO blobs (user_id, id, size) VALUES ($1, $2, $3)
             ON CONFLICT (user_id, id) DO UPDATE SET size = EXCLUDED.size, created_at = now()",
        )
        .bind(user.id)
        .bind(req.id)
        .bind(req.size)
        .execute(&mut *tx)
        .await?;
        tx.commit().await
    }
    .await;
    if let Err(e) = written {
        usage::undo_reserve(&state, user.id, delta).await;
        return Err(db_error(e));
    }
    usage::release(&state, user.id, -delta).await;
    Ok(Json(UrlOut { url: store.upload_url(&key(user.id, req.id), req.size as u64) }))
}

/// Confirm an upload: the object must be there at exactly the size that was reserved.
pub async fn commit(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Done>, ApiError> {
    let user = accounts::session_user(&state, &headers).await?;
    let store = store(&state)?;
    let mut tx = state.db.begin().await.map_err(db_error)?;
    let row: Option<(i64, bool)> = sqlx::query_as("SELECT size, committed FROM blobs WHERE user_id = $1 AND id = $2 FOR UPDATE")
        .bind(user.id)
        .bind(id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(db_error)?;
    let Some((size, committed)) = row else {
        return Err(ApiError(StatusCode::CONFLICT, "upload_missing"));
    };
    if committed {
        return Ok(Json(Done { ok: true }));
    }
    match store.size(&key(user.id, id)).await.map_err(storage_error)? {
        Some(n) if n as i64 == size => {}
        _ => return Err(ApiError(StatusCode::BAD_REQUEST, "upload_incomplete")),
    }
    let updated = sqlx::query("UPDATE blobs SET committed = true WHERE user_id = $1 AND id = $2")
        .bind(user.id)
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    if updated.rows_affected() != 1 {
        return Err(ApiError(StatusCode::CONFLICT, "upload_missing"));
    }
    tx.commit().await.map_err(db_error)?;
    Ok(Json(Done { ok: true }))
}
