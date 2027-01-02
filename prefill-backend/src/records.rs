//! Shared encrypted-record wire types and SQL operations.
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, PgPool, Postgres, Transaction};
use uuid::Uuid;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};

pub const MAX_RECORD_BYTES: usize = 64 * 1024 * 1024;
pub const MIN_RECORD_BYTES: usize = 40;
const PAGE_DEFAULT: i64 = 100;
const PAGE_MAX: i64 = 500;

#[derive(Deserialize)]
pub struct PutRequest {
    pub category: Option<String>,
    pub base_version: i32,
    pub ciphertext: String,
}

#[derive(Deserialize)]
pub struct DeleteQuery {
    pub base_version: i32,
}

#[derive(Deserialize)]
pub struct ListQuery {
    #[serde(default)]
    pub since: i64,
    pub limit: Option<i64>,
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
    pub id: Uuid,
    pub version: i32,
    pub seq: i64,
    pub deleted: bool,
    pub ciphertext: String,
}

impl From<RecordRow> for RecordOut {
    fn from(row: RecordRow) -> Self {
        Self {
            id: row.id,
            version: row.version,
            seq: row.seq,
            deleted: row.deleted,
            ciphertext: URL_SAFE_NO_PAD.encode(row.ciphertext),
        }
    }
}

#[derive(Serialize)]
pub struct ListResponse {
    pub records: Vec<RecordOut>,
    pub next: i64,
    pub more: bool,
}

pub struct Existing {
    pub version: i32,
    pub size: i64,
    pub deleted: bool,
}

pub async fn existing(tx: &mut Transaction<'_, Postgres>, user: Uuid, id: Uuid) -> Result<Option<Existing>, sqlx::Error> {
    let row = sqlx::query_as::<_, (i32, i32, bool)>(
        "SELECT version, octet_length(ciphertext), deleted FROM records WHERE user_id = $1 AND id = $2 FOR UPDATE",
    )
    .bind(user).bind(id).fetch_optional(&mut **tx).await?;
    Ok(row.map(|(version, size, deleted)| Existing { version, size: size as i64, deleted }))
}

pub async fn page(pool: &PgPool, user: Uuid, q: ListQuery) -> Result<ListResponse, sqlx::Error> {
    let limit = q.limit.unwrap_or(PAGE_DEFAULT).clamp(1, PAGE_MAX);
    let mut rows = sqlx::query_as::<_, RecordRow>(
        "SELECT id, version, seq, deleted, ciphertext FROM records
         WHERE user_id = $1 AND seq > $2 ORDER BY seq LIMIT $3",
    )
    .bind(user).bind(q.since.max(0)).bind(limit + 1).fetch_all(pool).await?;
    let more = rows.len() as i64 > limit;
    rows.truncate(limit as usize);
    let next = rows.last().map_or(q.since.max(0), |r| r.seq);
    Ok(ListResponse { records: rows.into_iter().map(Into::into).collect(), next, more })
}

pub async fn one(pool: &PgPool, user: Uuid, id: Uuid) -> Result<Option<RecordOut>, sqlx::Error> {
    sqlx::query_as::<_, RecordRow>(
        "SELECT id, version, seq, deleted, ciphertext FROM records WHERE user_id=$1 AND id=$2 AND NOT deleted",
    )
    .bind(user).bind(id).fetch_optional(pool).await.map(|row| row.map(Into::into))
}

pub enum VersionError {
    Deleted,
    Conflict,
}

pub fn next_version(old: Option<&Existing>, base: i32) -> Result<(i64, i32), VersionError> {
    match old {
        None if base == 0 => Ok((0, 1)),
        Some(o) if o.deleted => Err(VersionError::Deleted),
        Some(o) if o.version == base => Ok((o.size, o.version + 1)),
        _ => Err(VersionError::Conflict),
    }
}

pub async fn put(
    tx: &mut Transaction<'_, Postgres>,
    user: Uuid,
    id: Uuid,
    version: i32,
    ciphertext: &[u8],
    category: Option<&str>,
) -> Result<i64, sqlx::Error> {
    let class = match category { Some("trash") => 0i16, Some("file") => 1, _ => 2 };
    sqlx::query_scalar(
        "INSERT INTO records (user_id, id, version, seq, ciphertext, storage_class)
         VALUES ($1, $2, $3, nextval('record_seq'), $4, $5)
         ON CONFLICT (user_id, id) DO UPDATE
             SET version = EXCLUDED.version, seq = EXCLUDED.seq,
                 storage_class = EXCLUDED.storage_class, ciphertext = EXCLUDED.ciphertext, updated_at = now()
         RETURNING seq",
    )
    .bind(user).bind(id).bind(version).bind(ciphertext).bind(class)
    .fetch_one(&mut **tx).await
}

pub async fn tombstone(tx: &mut Transaction<'_, Postgres>, user: Uuid, id: Uuid) -> Result<i64, sqlx::Error> {
    sqlx::query_scalar(
        "UPDATE records SET version = version + 1, seq = nextval('record_seq'), deleted = true,
                            ciphertext = ''::bytea, updated_at = now()
         WHERE user_id = $1 AND id = $2 RETURNING seq",
    )
    .bind(user).bind(id).fetch_one(&mut **tx).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_respect_creation_deletion_and_conflicts() {
        assert_eq!(next_version(None, 0).ok(), Some((0, 1)));
        assert!(matches!(next_version(None, 1), Err(VersionError::Conflict)));
        let mut old = Existing { version: 3, size: 42, deleted: false };
        assert_eq!(next_version(Some(&old), 3).ok(), Some((42, 4)));
        assert!(matches!(next_version(Some(&old), 2), Err(VersionError::Conflict)));
        old.deleted = true;
        assert!(matches!(next_version(Some(&old), 3), Err(VersionError::Deleted)));
    }
}
