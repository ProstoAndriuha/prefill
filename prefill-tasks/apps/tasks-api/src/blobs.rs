//! Large encrypted files in object storage.
//!
//! The browser encrypts a file and uploads the ciphertext straight to the bucket with a signed
//! URL from here. The server never sees the bytes or what the file is. It keeps a ledger of
//! sizes, so a file counts against the plan from the moment it is reserved, and it deletes the
//! object when the browser says the file is gone (or when an upload is never finished).

use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use prefill_account::Purge;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    accounts::{self, db_error},
    records::check_can_write,
    usage,
    s3::ObjectStore,
    util::{ApiError, Done},
    AppState,
};

/// Most ciphertext one file may be (a 100 MiB file plus its per-chunk overhead).
pub const MAX_BLOB_BYTES: i64 = 104 * 1024 * 1024;
/// An upload that is not confirmed within this long is thrown away.
const PENDING_MINUTES: i32 = 60;

const NOT_CONFIGURED: ApiError = ApiError(StatusCode::SERVICE_UNAVAILABLE, "storage_unavailable");

fn key(user: Uuid, id: Uuid) -> String {
    format!("{user}/{id}")
}

fn store(state: &AppState) -> Result<&ObjectStore, ApiError> {
    state.store.as_deref().ok_or(NOT_CONFIGURED)
}

fn storage_error(e: anyhow::Error) -> ApiError {
    tracing::error!(error = %e, "object storage call failed");
    ApiError(StatusCode::BAD_GATEWAY, "storage_error")
}

#[derive(Serialize)]
pub struct Info {
    enabled: bool,
    max_bytes: i64,
}

pub async fn info(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Info>, ApiError> {
    accounts::session_user(&state, &headers).await?;
    Ok(Json(Info { enabled: state.store.is_some(), max_bytes: MAX_BLOB_BYTES }))
}

#[derive(Deserialize)]
pub struct Reserve {
    id: Uuid,
    size: i64,
}

#[derive(Serialize)]
pub struct UrlOut {
    url: String,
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
async fn release(state: &AppState, user: Uuid, id: Uuid) -> Result<(), ApiError> {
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

// The account service compares the complete inventory with its ledger before
// selecting an item. A pending upload deliberately prevents that match.
#[derive(Serialize, Deserialize, sqlx::FromRow, PartialEq)]
pub struct Candidate {
    id: Uuid,
    class: i16,
    created: i64,
    token: i32,
    bytes: i64,
    external: bool,
}

const INVENTORY: &str = "
    SELECT COALESCE(r.id,b.id) AS id,
      CASE WHEN r.storage_class=0 THEN 0 WHEN b.id IS NOT NULL THEN 1 ELSE r.storage_class END::smallint AS class,
      (extract(epoch FROM COALESCE(b.created_at,r.created_at))*1000000)::bigint AS created,
      COALESCE(r.version,0) AS token,
      (COALESCE(octet_length(r.ciphertext),0)::bigint+COALESCE(b.size,0)) AS bytes,
      b.id IS NOT NULL AS external
    FROM (SELECT * FROM records WHERE user_id=$1 AND NOT deleted) r
    FULL JOIN (SELECT * FROM blobs WHERE user_id=$1 AND committed) b ON r.id=b.id";

pub async fn inventory(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<Purge>,
) -> Result<Json<Vec<Candidate>>, ApiError> {
    if !state.accounts.is_internal(&headers) {
        return Err(ApiError(StatusCode::FORBIDDEN, "forbidden"));
    }
    let rows = sqlx::query_as::<_, Candidate>(INVENTORY)
        .bind(req.user_id)
        .fetch_all(&state.db)
        .await
        .map_err(db_error)?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
pub struct Eviction {
    user_id: Uuid,
    item: Candidate,
}

/// The caller holds the account usage lock and debits the ledger itself.
/// A lost response stops further deletions until a recount reconciles usage.
pub async fn evict(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<Eviction>,
) -> Result<Json<Done>, ApiError> {
    if !state.accounts.is_internal(&headers) {
        return Err(ApiError(StatusCode::FORBIDDEN, "forbidden"));
    }
    let mut tx = state.db.begin().await.map_err(db_error)?;
    let user = req.user_id;
    let id = req.item.id;
    for sql in [
        "SELECT id FROM records WHERE user_id=$1 AND id=$2 FOR UPDATE",
        "SELECT id FROM blobs WHERE user_id=$1 AND id=$2 FOR UPDATE",
    ] {
        sqlx::query(sql)
            .bind(user)
            .bind(id)
            .execute(&mut *tx)
            .await
            .map_err(db_error)?;
    }
    let row = sqlx::query_as::<_, Candidate>(sqlx::AssertSqlSafe(format!("{INVENTORY} WHERE COALESCE(r.id,b.id)=$2")))
        .bind(user)
        .bind(id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(db_error)?;
    if row.as_ref() != Some(&req.item) {
        return Err(ApiError(StatusCode::CONFLICT, "item_changed"));
    }
    if req.item.external {
        sqlx::query("DELETE FROM blobs WHERE user_id=$1 AND id=$2")
            .bind(user)
            .bind(id)
            .execute(&mut *tx)
            .await
            .map_err(db_error)?;
    }
    sqlx::query("UPDATE records SET deleted=true,ciphertext=''::bytea,version=version+1,seq=nextval('record_seq'),updated_at=now() WHERE user_id=$1 AND id=$2 AND NOT deleted")
        .bind(user).bind(id).execute(&mut *tx).await.map_err(db_error)?;
    sqlx::query("DELETE FROM reminders WHERE user_id=$1 AND record_id=$2")
        .bind(user)
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    if req.item.external {
        store(&state)?.delete(&key(user, id)).await.map_err(storage_error)?;
    }
    tx.commit().await.map_err(db_error)?;
    Ok(Json(Done { ok: true }))
}
