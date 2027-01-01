use super::*;

/// A short-lived URL to download one of your files from.
pub async fn download(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<UrlOut>, ApiError> {
    let user = accounts::session_user(&state, &headers).await?;
    let store = store(&state)?;
    let found: Option<bool> = sqlx::query_scalar("SELECT committed FROM blobs WHERE user_id = $1 AND id = $2 AND NOT EXISTS (SELECT 1 FROM records WHERE user_id=$1 AND id=$2 AND (storage_class=0 OR deleted))")
        .bind(user.id)
        .bind(id)
        .fetch_optional(&state.db)
        .await
        .map_err(db_error)?;
    match found {
        Some(true) => Ok(Json(UrlOut { url: store.download_url(&key(user.id, id)) })),
        _ => Err(ApiError(StatusCode::NOT_FOUND, "not_found")),
    }
}

/// Free a file's space. Deleting one that is already gone is fine.
pub async fn remove(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Done>, ApiError> {
    let user = accounts::session_user(&state, &headers).await?;
    if !state.limits.writes.allow(&user.id.to_string()) {
        return Err(ApiError::RATE_LIMITED);
    }
    let store = store(&state)?;
    // Object first: if the bucket is down the row stays, and the delete can be tried again.
    store.delete(&key(user.id, id)).await.map_err(storage_error)?;
    release(&state, user.id, id).await?;
    Ok(Json(Done { ok: true }))
}

/// Drop a blob's ledger row and give its bytes back.
pub(super) async fn release(state: &AppState, user: Uuid, id: Uuid) -> Result<(), ApiError> {
    let mut tx = state.db.begin().await.map_err(db_error)?;
    usage::lock_user(&mut tx, user).await?;
    let size: Option<i64> = sqlx::query_scalar("DELETE FROM blobs WHERE user_id = $1 AND id = $2 RETURNING size")
        .bind(user)
        .bind(id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(db_error)?;
    tx.commit().await.map_err(db_error)?;
    if let Some(size) = size {
        usage::release(state, user, size).await;
    }
    Ok(())
}

/// When an account is deleted: remove every one of its objects. Errors stop the purge, so it can be retried.
pub async fn purge_user(state: &AppState, user: Uuid) -> Result<(), ApiError> {
    let ids: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM blobs WHERE user_id = $1")
        .bind(user)
        .fetch_all(&state.db)
        .await
        .map_err(db_error)?;
    if ids.is_empty() {
        return Ok(());
    }
    let store = store(state)?;
    for id in ids {
        store.delete(&key(user, id)).await.map_err(storage_error)?;
    }
    Ok(())
}

/// Throw away uploads that were reserved but never confirmed.
pub async fn reap_pending(state: &AppState, store: &ObjectStore) -> anyhow::Result<u64> {
    let stale: Vec<(Uuid, Uuid)> = sqlx::query_as(
        "SELECT user_id, id FROM blobs WHERE NOT committed AND created_at < now() - make_interval(mins => $1)",
    )
    .bind(PENDING_MINUTES)
    .fetch_all(&state.db)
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
    usage::lock_user(&mut tx, user).await.map_err(|_| anyhow::anyhow!("could not lock upload owner"))?;
    let claimed: Option<i64> = sqlx::query_scalar(
        "DELETE FROM blobs WHERE user_id = $1 AND id = $2 AND NOT committed
         AND created_at < now() - make_interval(mins => $3) RETURNING size",
    )
    .bind(user)
    .bind(id)
    .bind(PENDING_MINUTES)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(size) = claimed else {
        return Ok(false);
    };
    let object = key(user, id);
    store.delete(&object).await?;
    tx.commit().await?;
    usage::release(state, user, size).await;
    Ok(true)
}
