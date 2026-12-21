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
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use crate::{
    auth::{self, Session},
    members,
    util::{b64_decode, b64_encode, ApiError},
    AppState,
};

/// One record's ciphertext is capped at 1 MiB. Anything bigger (attachments)
/// will go to object storage, not through here.
/// A sanity bound on one write, not a product limit: what a person may keep is their plan's storage.
pub const MAX_RECORD_BYTES: usize = 64 * 1024 * 1024;
/// A 24-byte nonce plus a 16-byte tag is the least any sealed record can be.
const MIN_RECORD_BYTES: usize = 40;
const PAGE_DEFAULT: i64 = 100;
const PAGE_MAX: i64 = 500;

#[derive(Deserialize)]
pub struct PutRequest {
    category: Option<String>,
    /// The version this edit started from; 0 to create.
    base_version: i32,
    ciphertext: String,
}

#[derive(Serialize)]
pub struct PutResponse {
    version: i32,
    seq: i64,
    /// Total stored across every prefill app after this write, so the UI can update its bar.
    storage_used_bytes: i64,
}

#[derive(Deserialize)]
pub struct DeleteQuery {
    base_version: i32,
}

#[derive(Deserialize)]
pub struct ListQuery {
    #[serde(default)]
    since: i64,
    limit: Option<i64>,
}

#[derive(FromRow)]
struct RecordRow {
    id: Uuid,
    version: i32,
    seq: i64,
    deleted: bool,
    ciphertext: Vec<u8>,
}

#[derive(Serialize)]
pub struct RecordOut {
    id: Uuid,
    version: i32,
    seq: i64,
    deleted: bool,
    /// Empty for a deleted record.
    ciphertext: String,
}

#[derive(Serialize)]
pub struct ListResponse {
    records: Vec<RecordOut>,
    /// Ask for `since=next` to continue.
    next: i64,
    more: bool,
}

/// Writes need a verified account and are rate limited per person.
pub(crate) fn check_can_write(state: &AppState, me: &Session) -> Result<(), ApiError> {
    me.require_verified()?;
    if let Err(wait) = state.limits.writes.check(&me.id.to_string()) {
        return Err(ApiError::rate_limited(wait));
    }
    Ok(())
}

struct Existing {
    version: i32,
    size: i64,
    deleted: bool,
}

async fn existing(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, user_id: Uuid, id: Uuid) -> Result<Option<Existing>, ApiError> {
    let row = sqlx::query_as::<_, (i32, i32, bool)>(
        "SELECT version, octet_length(ciphertext), deleted FROM records WHERE user_id = $1 AND id = $2 FOR UPDATE",
    )
    .bind(user_id)
    .bind(id)
    .fetch_optional(&mut **tx)
    .await
    .map_err(auth::db_error)?;
    Ok(row.map(|(version, size, deleted)| Existing { version, size: size as i64, deleted }))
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
    let old = existing(&mut tx, me.id, id).await?;
    let (old_size, next_version) = match &old {
        None if req.base_version == 0 => (0, 1),
        Some(o) if o.deleted => return Err(ApiError(StatusCode::GONE, "record_deleted")),
        Some(o) if o.version == req.base_version => (o.size, o.version + 1),
        _ => return Err(ApiError(StatusCode::CONFLICT, "version_conflict")),
    };
    let delta = new_size - old_size;
    // Growing needs room across every app; shrinking is always allowed, so a full account
    // can always free space.
    let reserved = members::reserve(&state, me.id, delta).await?;
    let written = async {
        let seq: i64 = sqlx::query_scalar(
            "INSERT INTO records (user_id, id, version, seq, ciphertext, storage_class)
             VALUES ($1, $2, $3, nextval('record_seq'), $4, $5)
             ON CONFLICT (user_id, id) DO UPDATE
                 SET version = EXCLUDED.version, seq = EXCLUDED.seq,
                     storage_class = EXCLUDED.storage_class, ciphertext = EXCLUDED.ciphertext, updated_at = now()
             RETURNING seq",
        )
        .bind(me.id)
        .bind(id)
        .bind(next_version)
        .bind(&ciphertext)
        .bind(match req.category.as_deref() { Some("trash") => 0i16, Some("file") => 1, _ => 2 })
        .fetch_one(&mut *tx)
        .await?;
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
    let Some(old) = existing(&mut tx, me.id, id).await? else {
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
    let seq: i64 = sqlx::query_scalar(
        "UPDATE records SET version = version + 1, seq = nextval('record_seq'), deleted = true,
                            ciphertext = ''::bytea, updated_at = now()
         WHERE user_id = $1 AND id = $2 RETURNING seq",
    )
    .bind(me.id)
    .bind(id)
    .fetch_one(&mut *tx)
    .await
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
    let limit = q.limit.unwrap_or(PAGE_DEFAULT).clamp(1, PAGE_MAX);
    // One extra row tells us whether there is another page.
    let mut rows = sqlx::query_as::<_, RecordRow>(
        "SELECT id, version, seq, deleted, ciphertext FROM records
         WHERE user_id = $1 AND seq > $2 ORDER BY seq LIMIT $3",
    )
    .bind(user.id)
    .bind(q.since.max(0))
    .bind(limit + 1)
    .fetch_all(&state.db)
    .await
    .map_err(auth::db_error)?;
    let more = rows.len() as i64 > limit;
    rows.truncate(limit as usize);
    let next = rows.last().map_or(q.since.max(0), |r| r.seq);
    let records = rows
        .into_iter()
        .map(|r| RecordOut {
            id: r.id,
            version: r.version,
            seq: r.seq,
            deleted: r.deleted,
            ciphertext: b64_encode(&r.ciphertext),
        })
        .collect();
    Ok(Json(ListResponse { records, next, more }))
}

/// Resolve an attachment reference using the same account boundary as list.
pub async fn one(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Json<RecordOut>, ApiError> {
    let user = auth::me(&state, &headers).await?;
    let r = sqlx::query_as::<_, RecordRow>(
        "SELECT id, version, seq, deleted, ciphertext FROM records WHERE user_id=$1 AND id=$2 AND NOT deleted",
    )
    .bind(user.id)
    .bind(id)
    .fetch_optional(&state.db)
    .await
    .map_err(auth::db_error)?
    .ok_or(ApiError(StatusCode::NOT_FOUND, "not_found"))?;
    Ok(Json(RecordOut {
        id,
        version: r.version,
        seq: r.seq,
        deleted: false,
        ciphertext: b64_encode(&r.ciphertext),
    }))
}
