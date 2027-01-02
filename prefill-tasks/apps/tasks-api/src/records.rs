//! Encrypted record storage and sync.
//!
//! A record is an id, a version and a blob the server can't read: a list, a task, a
//! tag or a setting. Writes name the version they started from (optimistic concurrency),
//! count against the prefill plan's storage limit, and are refused for unverified accounts. Devices catch
//! up by asking for everything after the last `seq` they saw.

use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use serde::Serialize;
use uuid::Uuid;

use crate::{
    accounts::{self, db_error, Identity},
    usage,
    util::{b64_decode, ApiError},
    AppState,
};

pub use prefill_backend::records::{DeleteQuery, ListQuery, ListResponse, PutRequest, RecordOut, MAX_RECORD_BYTES};
use prefill_backend::records::{existing, next_version, VersionError, MIN_RECORD_BYTES};

#[derive(Serialize)]
pub struct PutResponse {
    version: i32,
    seq: i64,
    /// Everything stored across prefill after this write, so the UI can update its bar.
    /// Missing when the account service couldn't be asked just now.
    storage_used_bytes: Option<i64>,
}

/// Writes need a verified account and are rate limited per user.
pub(crate) fn check_can_write(state: &AppState, user: &Identity) -> Result<(), ApiError> {
    if !user.email_verified {
        return Err(ApiError(StatusCode::FORBIDDEN, "email_unverified"));
    }
    if !state.limits.writes.allow(&user.id.to_string()) {
        return Err(ApiError::RATE_LIMITED);
    }
    Ok(())
}

pub async fn put(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(req): Json<PutRequest>,
) -> Result<Json<PutResponse>, ApiError> {
    let user = accounts::session_user(&state, &headers).await?;
    check_can_write(&state, &user)?;
    let ciphertext = b64_decode(&req.ciphertext, MIN_RECORD_BYTES..=MAX_RECORD_BYTES)
        .ok_or(ApiError(StatusCode::BAD_REQUEST, "invalid_record"))?;
    if req.base_version < 0 {
        return Err(ApiError(StatusCode::BAD_REQUEST, "invalid_record"));
    }
    let new_size = ciphertext.len() as i64;

    let mut tx = state.db.begin().await.map_err(db_error)?;
    usage::lock_user(&mut tx, user.id).await?;
    let old = existing(&mut tx, user.id, id).await.map_err(db_error)?;
    let (old_size, next_version) = next_version(old.as_ref(), req.base_version).map_err(|e| match e {
        VersionError::Deleted => ApiError(StatusCode::GONE, "record_deleted"),
        VersionError::Conflict => ApiError(StatusCode::CONFLICT, "version_conflict"),
    })?;
    let delta = new_size - old_size;
    // Growing needs room on the plan first; shrinking is always allowed, so a full
    // account can always free space.
    let reserved = usage::reserve(&state, user.id, delta).await?;

    let written = async {
        let seq = prefill_backend::records::put(
            &mut tx, user.id, id, next_version, &ciphertext, req.category.as_deref(),
        ).await?;
        tx.commit().await?;
        Ok::<_, sqlx::Error>(seq)
    }
    .await;
    let seq = match written {
        Ok(seq) => seq,
        Err(e) => {
            usage::undo_reserve(&state, user.id, delta).await;
            return Err(db_error(e));
        }
    };
    let now = match reserved {
        Some(u) => Some(u),
        None => usage::release(&state, user.id, -delta).await,
    };
    Ok(Json(PutResponse { version: next_version, seq, storage_used_bytes: now.map(|u| u.used) }))
}

pub async fn delete(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Query(q): Query<DeleteQuery>,
) -> Result<Json<PutResponse>, ApiError> {
    let user = accounts::session_user(&state, &headers).await?;
    if !state.limits.writes.allow(&user.id.to_string()) {
        return Err(ApiError::RATE_LIMITED);
    }
    let mut tx = state.db.begin().await.map_err(db_error)?;
    usage::lock_user(&mut tx, user.id).await?;
    let Some(old) = existing(&mut tx, user.id, id).await.map_err(db_error)? else {
        return Err(ApiError(StatusCode::NOT_FOUND, "not_found"));
    };
    if old.deleted {
        // Deleting twice is fine: report the state it is already in.
        return Ok(Json(PutResponse { version: old.version, seq: 0, storage_used_bytes: None }));
    }
    if old.version != q.base_version {
        return Err(ApiError(StatusCode::CONFLICT, "version_conflict"));
    }
    let seq = prefill_backend::records::tombstone(&mut tx, user.id, id).await
    .map_err(db_error)?;
    // A deleted task never reminds anyone.
    sqlx::query("DELETE FROM reminders WHERE user_id = $1 AND record_id = $2")
        .bind(user.id)
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    tx.commit().await.map_err(db_error)?;
    let now = usage::release(&state, user.id, old.size).await;
    Ok(Json(PutResponse { version: old.version + 1, seq, storage_used_bytes: now.map(|u| u.used) }))
}

pub async fn list(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<ListQuery>,
) -> Result<Json<ListResponse>, ApiError> {
    let user = accounts::session_user(&state, &headers).await?;
    let page = prefill_backend::records::page(&state.db, user.id, q).await.map_err(db_error)?;
    Ok(Json(page))
}

/// Resolve an attachment reference using the same account boundary as list.
pub async fn one(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Json<RecordOut>, ApiError> {
    let user = accounts::session_user(&state, &headers).await?;
    let record = prefill_backend::records::one(&state.db, user.id, id)
        .await
        .map_err(db_error)?
        .ok_or(ApiError(StatusCode::NOT_FOUND, "not_found"))?;
    Ok(Json(record))
}
