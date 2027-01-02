use super::*;

/// Confirm an upload: the object must be there at exactly the size that was reserved.
pub async fn commit(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Done>, ApiError> {
    let user = auth::me(&state, &headers).await?;
    let store = store(&state)?;
    let mut tx = state.db.begin().await.map_err(auth::db_error)?;
    let row: Option<(i64, bool)> = sqlx::query_as("SELECT size, committed FROM blobs WHERE user_id = $1 AND id = $2 FOR UPDATE")
        .bind(user.id)
        .bind(id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(auth::db_error)?;
    let Some((size, committed)) = row else {
        return Err(ApiError(StatusCode::CONFLICT, "upload_missing"));
    };
    if committed {
        return Ok(Json(Done { ok: true }));
    }
    match store.size(&key(&state, user.id, id)).await.map_err(storage_error)? {
        Some(n) if n as i64 == size => {}
        _ => return Err(ApiError(StatusCode::BAD_REQUEST, "upload_incomplete")),
    }
    let updated = sqlx::query("UPDATE blobs SET committed = true WHERE user_id = $1 AND id = $2")
        .bind(user.id)
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(auth::db_error)?;
    if updated.rows_affected() != 1 {
        return Err(ApiError(StatusCode::CONFLICT, "upload_missing"));
    }
    tx.commit().await.map_err(auth::db_error)?;
    Ok(Json(Done { ok: true }))
}

/// A short-lived URL to download one of your files from.
pub async fn download(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<UrlOut>, ApiError> {
    let user = auth::me(&state, &headers).await?;
    let store = store(&state)?;
    let found: Option<bool> = sqlx::query_scalar("SELECT committed FROM blobs WHERE user_id = $1 AND id = $2 AND NOT EXISTS (SELECT 1 FROM records WHERE user_id=$1 AND id=$2 AND (storage_class=0 OR deleted))")
        .bind(user.id)
        .bind(id)
        .fetch_optional(&state.db)
        .await
        .map_err(auth::db_error)?;
    match found {
        Some(true) => Ok(Json(UrlOut { url: store.download_url(&key(&state, user.id, id)) })),
        _ => Err(ApiError(StatusCode::NOT_FOUND, "not_found")),
    }
}

/// Free a file's space. Deleting one that is already gone is fine.
pub async fn remove(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Done>, ApiError> {
    let user = auth::me(&state, &headers).await?;
    if let Err(wait) = state.limits.writes.check(&user.id.to_string()) {
        return Err(ApiError::rate_limited(wait));
    }
    let store = store(&state)?;
    // Object first: if the bucket is down the row stays, and the delete can be tried again.
    discard(store,&state,user.id,id).await?;
    release(&state, user.id, id).await?;
    Ok(Json(Done { ok: true }))
}

/// Drop a blob's ledger row and give its bytes back.
pub(super) async fn release(state: &AppState, user: Uuid, id: Uuid) -> Result<(), ApiError> {
    let size: Option<i64> = sqlx::query_scalar("DELETE FROM blobs WHERE user_id = $1 AND id = $2 RETURNING size")
        .bind(user)
        .bind(id)
        .fetch_optional(&state.db)
        .await
        .map_err(auth::db_error)?;
    if let Some(size) = size {
        members::give_back(state, user, size).await;
    }
    Ok(())
}

/// Before an account is deleted: remove every one of its objects. Errors stop the deletion, so it can be retried.
pub async fn purge_user(state: &AppState, user: Uuid) -> Result<(), ApiError> {
    let ids: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM blobs WHERE user_id = $1")
        .bind(user)
        .fetch_all(&state.db)
        .await
        .map_err(auth::db_error)?;
    if ids.is_empty() {
        return Ok(());
    }
    let store = store(state)?;
    for id in ids {
        discard(store,state,user,id).await?;
    }
    Ok(())
}

/// Throw away uploads that were reserved but never confirmed.
pub async fn reap_pending(state: &AppState, store: &ObjectStore) -> anyhow::Result<u64> {
    let db = &state.db;
    let stale: Vec<(Uuid, Uuid)> = sqlx::query_as(
        "SELECT user_id, id FROM blobs WHERE NOT committed AND created_at < now() - make_interval(mins => $1)",
    )
    .bind(PENDING_MINUTES)
    .fetch_all(db)
    .await?;
    let mut n = 0;
    for (user, id) in stale {
        match reap_candidate(state, store, user, id).await {
            Ok(true) => n += 1,
            Ok(false) => {}
            Err(e) => tracing::warn!(error = %e, "could not remove an unfinished upload, will retry"),
        }
    }
    Ok(n)
}

// The scan is only a hint. Claim the still-expired row before any bucket call.
// DELETE waits for a concurrent renewal or commit and rechecks its predicate.
// Keep the lock through storage I/O so a failed delete rolls the claim back.
pub(crate) async fn reap_candidate(state: &AppState, store: &ObjectStore, user: Uuid, id: Uuid) -> anyhow::Result<bool> {
    let mut tx = state.db.begin().await?;
    members::lock(&mut tx, user).await.map_err(|_| anyhow::anyhow!("could not lock upload owner"))?;
    let claimed: Option<(i64, Option<String>)> = sqlx::query_as(
        "DELETE FROM blobs WHERE user_id = $1 AND id = $2 AND NOT committed
         AND created_at < now() - make_interval(mins => $3) RETURNING size, upload_id",
    )
    .bind(user)
    .bind(id)
    .bind(PENDING_MINUTES)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((size, upload)) = claimed else {
        return Ok(false);
    };
    let object = key(state, user, id);
    if let Some(upload) = upload {
        store.abort(&object, &upload).await?;
    }
    store.delete(&object).await?;
    tx.commit().await?;
    members::give_back(state, user, size).await;
    Ok(true)
}
