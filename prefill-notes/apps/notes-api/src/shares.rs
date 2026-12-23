//! View-only sharing for Drive, Docs and Sheets.
//!
//! The server stores ciphertext only. Public links carry the share key in the URL fragment;
//! account grants store the share key sealed to the recipient's public key, so the server
//! can hand over the wrapped key to that signed-in recipient without ever opening it.

use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use chrono::{DateTime, Utc};
use prefill_account::Error as AccountError;
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, PgPool};
use uuid::Uuid;

use crate::{
    auth,
    records::check_can_write,
    util::{b64_decode, b64_encode, normalize_email, ApiError, Done},
    AppState,
};

/// Large enough for a 25 MiB file plus base64 JSON overhead and the sealed envelope.
pub const MAX_SHARE_BYTES: usize = 40 * 1024 * 1024;
const MIN_SHARE_BYTES: usize = 40;

fn valid_token(token: &str) -> bool {
    (16..=96).contains(&token.len())
        && token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn valid_sealed_key(value: &str) -> bool {
    b64_decode(value, 40..=512).is_some()
}

#[derive(Deserialize)]
pub struct CreateRequest {
    token: String,
    item_id: Uuid,
    public: bool,
    owner_key: String,
    ciphertext: String,
    // Millis since epoch
    // None: Indefinite
    expires_at: Option<i64>,
}

fn expiry_patch<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<Option<i64>>, D::Error> {
    Option::<i64>::deserialize(d).map(Some)
}

fn deadline(ms: i64) -> Result<DateTime<Utc>, ApiError> {
    DateTime::from_timestamp_millis(ms)
        .filter(|time| *time > Utc::now())
        .ok_or(ApiError(StatusCode::BAD_REQUEST, "invalid_expiry_date"))
}

#[derive(Deserialize)]
pub struct UpdateRequest {
    public: Option<bool>,
    owner_key: Option<String>,
    token: Option<String>,
    ciphertext: Option<String>,
    /// Expected current revision of the share; if set and mismatched, the update is rejected with 409.
    expected_revision: Option<i64>,
    // Omitted preserves the deadline, explicit null removes it.
    #[serde(default, deserialize_with = "expiry_patch")]
    expires_at: Option<Option<i64>>,
}

fn check_expected_revision(current: i64, expected: Option<i64>) -> Result<(), ApiError> {
    if let Some(exp) = expected {
        if exp != current {
            return Err(ApiError(StatusCode::CONFLICT, "share_conflict"));
        }
    }
    Ok(())
}

#[derive(Serialize)]
pub struct GrantOut {
    user_id: Uuid,
    email: String,
    created_at: i64,
}

#[derive(FromRow)]
struct GrantRow {
    user_id: Uuid,
    email: String,
    created_at: i64,
}

#[derive(Serialize)]
pub struct ShareOut {
    id: Uuid,
    item_id: Uuid,
    token: String,
    public: bool,
    owner_key: String,
    revision: i64,
    updated_at: i64,
    grants: Vec<GrantOut>,
    expires_at: Option<i64>,
}

#[derive(FromRow)]
struct ShareRow {
    id: Uuid,
    item_id: Uuid,
    token: String,
    public: bool,
    owner_key: String,
    revision: i64,
    updated_at: i64,
    expires_at: Option<i64>,
}

#[derive(Serialize)]
pub struct ShareSummary {
    id: Uuid,
    item_id: Uuid,
    token: String,
    public: bool,
    revision: i64,
    updated_at: i64,
    expires_at: Option<i64>,
}

#[derive(Serialize)]
pub struct ListOut {
    shares: Vec<ShareSummary>,
}

async fn grants_for(db: &PgPool, share_id: Uuid) -> Result<Vec<GrantOut>, ApiError> {
    let rows: Vec<GrantRow> = sqlx::query_as(
        "SELECT user_id, email, (extract(epoch FROM created_at) * 1000)::BIGINT AS created_at
         FROM share_grants WHERE share_id = $1 ORDER BY created_at, email",
    )
    .bind(share_id)
    .fetch_all(db)
    .await
    .map_err(auth::db_error)?;
    Ok(rows
        .into_iter()
        .map(|r| GrantOut {
            user_id: r.user_id,
            email: r.email,
            created_at: r.created_at,
        })
        .collect())
}

fn into_out(row: ShareRow, grants: Vec<GrantOut>) -> ShareOut {
    ShareOut {
        id: row.id,
        item_id: row.item_id,
        token: row.token,
        public: row.public,
        owner_key: row.owner_key,
        revision: row.revision,
        updated_at: row.updated_at,
        expires_at: row.expires_at,
        grants,
    }
}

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

pub async fn item_share(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(item_id): Path<Uuid>,
) -> Result<Json<ShareOut>, ApiError> {
    let me = auth::me(&state, &headers).await?;
    let row: ShareRow = sqlx::query_as(
        "SELECT id, item_id, token, public, owner_key, revision,
                (extract(epoch FROM updated_at) * 1000)::BIGINT AS updated_at,
                (extract(epoch FROM expires_at) * 1000)::BIGINT AS expires_at
         FROM shares WHERE owner_id = $1 AND item_id = $2",
    )
    .bind(me.id)
    .bind(item_id)
    .fetch_optional(&state.db)
    .await
    .map_err(auth::db_error)?
    .ok_or(ApiError(StatusCode::NOT_FOUND, "share_not_found"))?;
    let grants = grants_for(&state.db, row.id).await?;
    Ok(Json(into_out(row, grants)))
}

pub async fn list(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<ListOut>, ApiError> {
    let me = auth::me(&state, &headers).await?;
    let rows: Vec<(Uuid, Uuid, String, bool, i64, i64, Option<i64>)> = sqlx::query_as(
        "SELECT id, item_id, token, public, revision, (extract(epoch FROM updated_at) * 1000)::BIGINT AS updated_at,
                (extract(epoch FROM expires_at) * 1000)::BIGINT AS expires_at
         FROM shares WHERE owner_id = $1 ORDER BY created_at",
    )
    .bind(me.id)
    .fetch_all(&state.db)
    .await
    .map_err(auth::db_error)?;
    let shares = rows
        .into_iter()
        .map(
            |(id, item_id, token, public, revision, updated_at, expires_at)| ShareSummary {
                id,
                item_id,
                token,
                public,
                revision,
                updated_at,
                expires_at,
            },
        )
        .collect();
    Ok(Json(ListOut { shares }))
}

#[derive(Deserialize)]
pub struct GrantRequest {
    email: String,
    wrapped_key: String,
}

pub async fn add_grant(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((id, user_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<GrantRequest>,
) -> Result<Json<GrantOut>, ApiError> {
    let me = auth::me(&state, &headers).await?;
    check_can_write(&state, &me)?;
    if user_id == me.id {
        return Err(ApiError(StatusCode::BAD_REQUEST, "invalid_grant"));
    }
    let email =
        normalize_email(&req.email).ok_or(ApiError(StatusCode::BAD_REQUEST, "invalid_grant"))?;
    if !valid_sealed_key(&req.wrapped_key) {
        return Err(ApiError(StatusCode::BAD_REQUEST, "invalid_grant"));
    }
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM shares WHERE id = $1 AND owner_id = $2)")
            .bind(id)
            .bind(me.id)
            .fetch_one(&state.db)
            .await
            .map_err(auth::db_error)?;
    if !exists {
        return Err(ApiError(StatusCode::NOT_FOUND, "share_not_found"));
    }
    let created_at: i64 = sqlx::query_scalar(
        "INSERT INTO share_grants (share_id, user_id, email, wrapped_key) VALUES ($1, $2, $3, $4)
         ON CONFLICT (share_id, user_id) DO UPDATE SET email = EXCLUDED.email, wrapped_key = EXCLUDED.wrapped_key
         RETURNING (extract(epoch FROM created_at) * 1000)::BIGINT",
    )
    .bind(id)
    .bind(user_id)
    .bind(&email)
    .bind(&req.wrapped_key)
    .fetch_one(&state.db)
    .await
    .map_err(auth::db_error)?;
    Ok(Json(GrantOut {
        user_id,
        email,
        created_at,
    }))
}

pub async fn remove_grant(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((id, user_id)): Path<(Uuid, Uuid)>,
) -> Result<Json<Done>, ApiError> {
    let me = auth::me(&state, &headers).await?;
    sqlx::query("DELETE FROM share_grants USING shares WHERE share_grants.share_id = shares.id AND shares.id = $1 AND shares.owner_id = $2 AND share_grants.user_id = $3")
        .bind(id)
        .bind(me.id)
        .bind(user_id)
        .execute(&state.db)
        .await
        .map_err(auth::db_error)?;
    Ok(Json(Done { ok: true }))
}

#[derive(Serialize)]
pub struct SharedOut {
    public: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    ciphertext: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    wrapped_key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    owner: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    item_id: Option<Uuid>,
}

/// Read a share by its token. Public shares need no session; private shares require the
/// signed-in recipient to have a grant, which includes the share key sealed to them.
pub async fn shared(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(token): Path<String>,
) -> Result<Json<SharedOut>, ApiError> {
    let row: Option<(Uuid, Uuid, Uuid, bool, Option<DateTime<Utc>>)> = sqlx::query_as(
        "SELECT id, owner_id, item_id, public, expires_at FROM shares WHERE token = $1",
    )
    .bind(&token)
    .fetch_optional(&state.db)
    .await
    .map_err(auth::db_error)?;
    let Some((id, owner_id, item_id, public, expires_at)) = row else {
        return Err(ApiError(StatusCode::NOT_FOUND, "share_not_found"));
    };

    // Check if share has expired
    if let Some(expiry) = expires_at {
        if expiry <= Utc::now() {
            return Err(ApiError(StatusCode::NOT_FOUND, "share_not_found"));
        }
    }

    if public {
        let ciphertext: Vec<u8> = sqlx::query_scalar("SELECT ciphertext FROM shares WHERE id = $1")
            .bind(id)
            .fetch_one(&state.db)
            .await
            .map_err(auth::db_error)?;
        return Ok(Json(SharedOut {
            public: true,
            ciphertext: Some(b64_encode(&ciphertext)),
            wrapped_key: None,
            owner: None,
            item_id: None,
        }));
    }
    let session = match state.accounts.session(&headers).await {
        Ok(s) => s,
        Err(AccountError::Unauthorized) => {
            return Err(ApiError(StatusCode::UNAUTHORIZED, "sign_in_required"))
        }
        Err(e) => return Err(ApiError(e.status(), e.code())),
    };
    if session.id == owner_id {
        return Ok(Json(SharedOut {
            public: false,
            ciphertext: None,
            wrapped_key: None,
            owner: Some(true),
            item_id: Some(item_id),
        }));
    }
    let wrapped: Option<String> = sqlx::query_scalar(
        "SELECT wrapped_key FROM share_grants WHERE share_id = $1 AND user_id = $2",
    )
    .bind(id)
    .bind(session.id)
    .fetch_optional(&state.db)
    .await
    .map_err(auth::db_error)?;
    let Some(wrapped_key) = wrapped else {
        return Err(ApiError(StatusCode::FORBIDDEN, "not_shared"));
    };
    let ciphertext: Vec<u8> = sqlx::query_scalar("SELECT ciphertext FROM shares WHERE id = $1")
        .bind(id)
        .fetch_one(&state.db)
        .await
        .map_err(auth::db_error)?;
    Ok(Json(SharedOut {
        public: false,
        ciphertext: Some(b64_encode(&ciphertext)),
        wrapped_key: Some(wrapped_key),
        owner: Some(false),
        item_id: None,
    }))
}

#[cfg(test)]
mod expiry_tests {
    use super::*;

    #[test]
    fn distinguish_missing_clear_and_set() {
        let patch = |json| {
            serde_json::from_str::<UpdateRequest>(json)
                .unwrap()
                .expires_at
        };
        assert_eq!(patch("{}"), None);
        assert_eq!(patch(r#"{"expires_at":null}"#), Some(None));
        assert_eq!(patch(r#"{"expires_at":123}"#), Some(Some(123)));
    }

    #[test]
    fn validate_and_preserve_milliseconds() {
        assert!(deadline(1).is_err());
        assert!(deadline(i64::MAX).is_err());
        let ms = Utc::now().timestamp_millis() + 60_123;
        assert_eq!(deadline(ms).ok().map(|d| d.timestamp_millis()), Some(ms));
    }

    #[test]
    fn expected_revision_rejects_stale_and_accepts_current_or_omitted() {
        assert!(check_expected_revision(2, None).is_ok());
        assert!(check_expected_revision(2, Some(2)).is_ok());
        let err = check_expected_revision(2, Some(1)).unwrap_err();
        assert_eq!(err.status, StatusCode::CONFLICT);
        assert_eq!(err.code, "share_conflict");
    }
}
