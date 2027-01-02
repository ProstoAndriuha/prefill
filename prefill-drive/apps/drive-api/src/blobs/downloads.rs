use super::*;

/// Confirm an upload: the object must be there at exactly the size that was reserved.
pub async fn commit(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Done>, ApiError> {
    let user = auth::me(&state, &headers).await?;
    let store = store(&state)?;
    let row: Option<(i64, bool)> = sqlx::query_as("SELECT size, committed FROM blobs WHERE user_id = $1 AND id = $2")
        .bind(user.id)
        .bind(id)
        .fetch_optional(&state.db)
        .await
        .map_err(auth::db_error)?;
    let Some((size, committed)) = row else {
        return Err(ApiError(StatusCode::NOT_FOUND, "not_found"));
    };
    if committed {
        return Ok(Json(Done { ok: true }));
    }
    match store.size(&key(user.id, id)).await.map_err(storage_error)? {
        Some(n) if n as i64 == size => {}
        _ => return Err(ApiError(StatusCode::BAD_REQUEST, "upload_incomplete")),
    }
    sqlx::query("UPDATE blobs SET committed = true WHERE user_id = $1 AND id = $2")
        .bind(user.id)
        .bind(id)
        .execute(&state.db)
        .await
        .map_err(auth::db_error)?;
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
        Some(true) => Ok(Json(UrlOut { url: store.download_url(&key(user.id, id)) })),
        _ => Err(ApiError(StatusCode::NOT_FOUND, "not_found")),
    }
}

/// Free a file's space. Deleting one that is already gone is fine.
pub async fn remove(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Done>, ApiError> {
    let user = auth::me(&state, &headers).await?;
    if !state.limits.writes.allow(&user.id.to_string()) {
        return Err(ApiError::RATE_LIMITED);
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
    let stale: Vec<(Uuid, Uuid, Option<String>)> = sqlx::query_as(
        "SELECT user_id, id, upload_id FROM blobs WHERE NOT committed AND created_at < now() - make_interval(mins => $1)",
    )
    .bind(PENDING_MINUTES)
    .fetch_all(db)
    .await?;
    let mut n = 0;
    for (user, id, upload) in stale {
        if let Some(upload)=upload {
            if store.abort(&key(user,id),&upload).await.is_err(){continue}
        }
        // One object that won't go must not hold up the rest; it is tried again next time.
        if let Err(e) = store.delete(&key(user, id)).await {
            tracing::warn!(error = %e, "could not remove an unfinished upload, will retry");
            continue;
        }
        if release(state, user, id).await.is_ok() {
            n += 1;
        }
    }
    Ok(n)
}
