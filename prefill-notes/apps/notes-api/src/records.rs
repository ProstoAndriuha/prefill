//! Encrypted record storage and sync.
//!
//! A record is an id, a version and a blob the server can't read. Writes name
//! the version they started from (optimistic concurrency), count against the
//! plan's storage limit across every prefill app (see `members`), and are
//! refused for unverified accounts. Devices catch up by asking for everything
//! after the last `seq` they saw.

use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use serde::Serialize;
use uuid::Uuid;

use crate::{
    auth::{self, Session},
    members,
    util::{b64_decode, ApiError},
    AppState,
};

pub use prefill_backend::records::{DeleteQuery, ListQuery, ListResponse, PutRequest, RecordOut, MAX_RECORD_BYTES};
use prefill_backend::records::{existing, next_version, VersionError, MIN_RECORD_BYTES};

#[derive(Serialize)]
pub struct PutResponse {
    version: i32,
    seq: i64,
    /// Total stored across every prefill app after this write, so the UI can update its bar.
    storage_used_bytes: i64,
}

/// Writes need a verified account and are rate limited per person.
pub(crate) fn check_can_write(state: &AppState, me: &Session) -> Result<(), ApiError> {
    me.require_verified()?;
    if let Err(wait) = state.limits.writes.check(&me.id.to_string()) {
        return Err(ApiError::rate_limited(wait));
    }
    Ok(())
}

pub async fn put(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(req): Json<PutRequest>,
) -> Result<Json<PutResponse>, ApiError> {
    let me = auth::me(&state, &headers).await?;
    check_can_write(&state, &me)?;
    let ciphertext = b64_decode(&req.ciphertext, MIN_RECORD_BYTES..=MAX_RECORD_BYTES)
        .ok_or(ApiError(StatusCode::BAD_REQUEST, "invalid_record"))?;
    if req.base_version < 0 {
        return Err(ApiError(StatusCode::BAD_REQUEST, "invalid_record"));
    }
    let new_size = ciphertext.len() as i64;

    let mut tx = state.db.begin().await.map_err(auth::db_error)?;
    members::lock(&mut tx, me.id).await?;
    let old = existing(&mut tx, me.id, id).await.map_err(auth::db_error)?;
    let (old_size, next_version) = next_version(old.as_ref(), req.base_version).map_err(|e| match e {
        VersionError::Deleted => ApiError(StatusCode::GONE, "record_deleted"),
        VersionError::Conflict => ApiError(StatusCode::CONFLICT, "version_conflict"),
    })?;
    let delta = new_size - old_size;
    // Growing needs room across every app; shrinking is always allowed, so a full account
    // can always free space.
    let reserved = members::reserve(&state, me.id, delta).await?;
    let written = async {
        let seq = prefill_backend::records::put(
            &mut tx, me.id, id, next_version, &ciphertext, req.category.as_deref(),
        ).await?;
        tx.commit().await?;
        Ok::<_, sqlx::Error>(seq)
    }
    .await;
    let seq = match written {
        Ok(seq) => seq,
        Err(e) => {
            members::give_back(&state, me.id, delta).await;
            return Err(auth::db_error(e));
        }
    };
    let usage = if delta < 0 { members::give_back(&state, me.id, -delta).await } else { reserved };
    let used = usage.map_or(me.plan.storage_used_bytes, |u| u.used);
    Ok(Json(PutResponse { version: next_version, seq, storage_used_bytes: used }))
}

pub async fn delete(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Query(q): Query<DeleteQuery>,
) -> Result<Json<PutResponse>, ApiError> {
    let me = auth::me(&state, &headers).await?;
    if let Err(wait) = state.limits.writes.check(&me.id.to_string()) {
        return Err(ApiError::rate_limited(wait));
    }
    let mut tx = state.db.begin().await.map_err(auth::db_error)?;
    members::lock(&mut tx, me.id).await?;
    let Some(old) = existing(&mut tx, me.id, id).await.map_err(auth::db_error)? else {
        return Err(ApiError(StatusCode::NOT_FOUND, "not_found"));
    };
    if old.deleted {
        // Deleting twice is fine: report the state it is already in.
        return Ok(Json(PutResponse { version: old.version, seq: 0, storage_used_bytes: me.plan.storage_used_bytes }));
    }
    if old.version != q.base_version {
        return Err(ApiError(StatusCode::CONFLICT, "version_conflict"));
    }
    let share_size: Option<i64> = sqlx::query_scalar(
        "SELECT octet_length(ciphertext)::BIGINT FROM shares WHERE owner_id = $1 AND item_id = $2 FOR UPDATE",
    )
    .bind(me.id)
    .bind(id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(auth::db_error)?;
    if share_size.is_some() {
        sqlx::query("DELETE FROM shares WHERE owner_id = $1 AND item_id = $2")
            .bind(me.id)
            .bind(id)
            .execute(&mut *tx)
            .await
            .map_err(auth::db_error)?;
    }
    let seq = prefill_backend::records::tombstone(&mut tx, me.id, id).await
    .map_err(auth::db_error)?;
    tx.commit().await.map_err(auth::db_error)?;
    let used = members::give_back(&state, me.id, old.size + share_size.unwrap_or(0)).await.map_or(me.plan.storage_used_bytes, |u| u.used);
    Ok(Json(PutResponse { version: old.version + 1, seq, storage_used_bytes: used }))
}

pub async fn list(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<ListQuery>,
) -> Result<Json<ListResponse>, ApiError> {
    let user = auth::me(&state, &headers).await?;
    let page = prefill_backend::records::page(&state.db, user.id, q).await.map_err(auth::db_error)?;
    Ok(Json(page))
}

/// Resolve an attachment reference using the same account boundary as list.
pub async fn one(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Json<RecordOut>, ApiError> {
    let user = auth::me(&state, &headers).await?;
    let record = prefill_backend::records::one(&state.db, user.id, id)
        .await
        .map_err(auth::db_error)?
        .ok_or(ApiError(StatusCode::NOT_FOUND, "not_found"))?;
    Ok(Json(record))
}
