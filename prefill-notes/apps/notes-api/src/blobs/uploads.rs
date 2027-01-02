use super::*;

/// Most ciphertext one file may be (a 100 MiB file plus its per-chunk overhead).
pub const MAX_BLOB_BYTES: i64 = 104 * 1024 * 1024;

/// An upload that is not confirmed within this long is thrown away.
pub(super) const PENDING_MINUTES: i32 = 60;

pub(super) const NOT_CONFIGURED: ApiError = ApiError(StatusCode::SERVICE_UNAVAILABLE, "storage_unavailable");

pub(super) fn key(state: &AppState, user: Uuid, id: Uuid) -> String {
    if state.accounts.app() == "drive" {
        return format!("drive/{user}/{id}");
    }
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
    auth::me(&state, &headers).await?;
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
    let user = auth::me(&state, &headers).await?;
    check_can_write(&state, &user)?;
    let store = store(&state)?;
    if req.size < 1 || req.size > MAX_BLOB_BYTES {
        return Err(ApiError(StatusCode::BAD_REQUEST, "invalid_blob"));
    }
    let mut tx = state.db.begin().await.map_err(auth::db_error)?;
    members::lock(&mut tx, user.id).await?;
    let old: Option<(i64, bool)> = sqlx::query_as("SELECT size, committed FROM blobs WHERE user_id = $1 AND id = $2 FOR UPDATE")
        .bind(user.id)
        .bind(req.id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(auth::db_error)?;
    let old_size = match old {
        Some((_, true)) => return Err(ApiError(StatusCode::CONFLICT, "blob_exists")),
        Some((size, false)) => size,
        None => 0,
    };
    if old_size != 0 && old_size != req.size {
        return Err(ApiError(StatusCode::CONFLICT,"upload_size_changed"));
    }
    let delta = req.size - old_size;
    members::reserve(&state, user.id, delta).await?;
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
        members::give_back(&state, user.id, delta).await;
        return Err(auth::db_error(e));
    }
    if delta < 0 {
        members::give_back(&state, user.id, -delta).await;
    }
    Ok(Json(UrlOut { url: store.upload_url(&key(&state, user.id, req.id), req.size as u64) }))
}

pub(super) const PART: i64 = 8 * 1024 * 1024;

#[derive(Deserialize)]
pub struct Parts {
    pub(super) tags: Option<Vec<String>>,
}

/// An upload id belongs to one reservation. The browser can request fresh
/// signed URLs for the same parts after a disconnect.
pub async fn parts(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(req): Json<Parts>,
) -> Result<Json<Vec<String>>, ApiError> {
    let user = auth::me(&state, &headers).await?;
    check_can_write(&state, &user)?;
    let store = store(&state)?;
    let mut tx = state.db.begin().await.map_err(auth::db_error)?;
    let (size, upload, committed): (i64, Option<String>, bool) =
        sqlx::query_as("SELECT size,upload_id,committed FROM blobs WHERE user_id=$1 AND id=$2 FOR UPDATE")
            .bind(user.id)
            .bind(id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(auth::db_error)?
            .ok_or(ApiError(StatusCode::NOT_FOUND, "upload_missing"))?;
    let key = key(&state, user.id, id);
    if committed {
        return Ok(Json(Vec::new()));
    }
    let count = (size + PART - 1) / PART;
    let mut urls = Vec::new();
    if let Some(tags) = req.tags {
        let upload = upload.ok_or(ApiError(StatusCode::CONFLICT, "upload_missing"))?;
        if tags.len() != count as usize {
            return Err(ApiError(StatusCode::BAD_REQUEST, "upload_incomplete"));
        }
        if store.size(&key).await.map_err(storage_error)? != Some(size as u64) {
            store.finish(&key, &upload, &tags).await.map_err(storage_error)?;
        }
    } else {
        let upload = match upload {
            Some(v) => v,
            None => store.begin(&key).await.map_err(storage_error)?,
        };
        sqlx::query("UPDATE blobs SET upload_id=$3,created_at=now() WHERE user_id=$1 AND id=$2")
            .bind(user.id)
            .bind(id)
            .bind(&upload)
            .execute(&mut *tx)
            .await
            .map_err(auth::db_error)?;
        for n in 0..count {
            urls.push(store.part_url(&key, &upload, n + 1, PART.min(size - n * PART)))
        }
    }
    tx.commit().await.map_err(auth::db_error)?;
    Ok(Json(urls))
}

pub(super) async fn discard(store: &ObjectStore, state: &AppState, user: Uuid, id: Uuid) -> Result<(), ApiError> {
    let upload: Option<String> = sqlx::query_scalar(
        "SELECT upload_id FROM blobs WHERE user_id=$1 AND id=$2 AND upload_id IS NOT NULL AND NOT committed",
    )
    .bind(user)
    .bind(id)
    .fetch_optional(&state.db)
    .await
    .map_err(auth::db_error)?;
    if let Some(upload) = upload {
        store.abort(&key(&state, user, id), &upload).await.map_err(storage_error)?;
    }
    store.delete(&key(&state, user, id)).await.map_err(storage_error)
}
