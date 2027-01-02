use super::*;

/// Large enough for a 25 MiB file plus base64 JSON overhead and the sealed envelope.
pub const MAX_SHARE_BYTES: usize = 40 * 1024 * 1024;

pub(super) const MIN_SHARE_BYTES: usize = 40;

pub(super) fn valid_token(token: &str) -> bool {
    (16..=96).contains(&token.len())
        && token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

pub(super) fn valid_sealed_key(value: &str) -> bool {
    b64_decode(value, 40..=512).is_some()
}

#[derive(Deserialize)]
pub struct CreateRequest {
    pub(super) token: String,
    pub(super) item_id: Uuid,
    pub(super) public: bool,
    pub(super) owner_key: String,
    pub(super) ciphertext: String,
    // Millis since epoch
    // None: Indefinite
    pub(super) expires_at: Option<i64>,
}

pub(super) fn expiry_patch<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<Option<i64>>, D::Error> {
    Option::<i64>::deserialize(d).map(Some)
}

pub(super) fn deadline(ms: i64) -> Result<DateTime<Utc>, ApiError> {
    DateTime::from_timestamp_millis(ms)
        .filter(|time| *time > Utc::now())
        .ok_or(ApiError(StatusCode::BAD_REQUEST, "invalid_expiry_date"))
}

#[derive(Deserialize)]
pub struct UpdateRequest {
    pub(super) public: Option<bool>,
    pub(super) owner_key: Option<String>,
    pub(super) token: Option<String>,
    pub(super) ciphertext: Option<String>,
    /// Expected current revision of the share; if set and mismatched, the update is rejected with 409.
    pub(super) expected_revision: Option<i64>,
    // Omitted preserves the deadline, explicit null removes it.
    #[serde(default, deserialize_with = "expiry_patch")]
    pub(super) expires_at: Option<Option<i64>>,
}

pub(super) fn check_expected_revision(current: i64, expected: Option<i64>) -> Result<(), ApiError> {
    if let Some(exp) = expected {
        if exp != current {
            return Err(ApiError(StatusCode::CONFLICT, "share_conflict"));
        }
    }
    Ok(())
}

#[derive(Serialize)]
pub struct GrantOut {
    pub(super) user_id: Uuid,
    pub(super) email: String,
    pub(super) created_at: i64,
}

#[derive(FromRow)]
pub(super) struct GrantRow {
    pub(super) user_id: Uuid,
    pub(super) email: String,
    pub(super) created_at: i64,
}

#[derive(Serialize)]
pub struct ShareOut {
    pub(super) id: Uuid,
    pub(super) item_id: Uuid,
    pub(super) token: String,
    pub(super) public: bool,
    pub(super) owner_key: String,
    pub(super) revision: i64,
    pub(super) updated_at: i64,
    pub(super) grants: Vec<GrantOut>,
    pub(super) expires_at: Option<i64>,
}

#[derive(FromRow)]
pub(super) struct ShareRow {
    pub(super) id: Uuid,
    pub(super) item_id: Uuid,
    pub(super) token: String,
    pub(super) public: bool,
    pub(super) owner_key: String,
    pub(super) revision: i64,
    pub(super) updated_at: i64,
    pub(super) expires_at: Option<i64>,
}

#[derive(Serialize)]
pub struct ShareSummary {
    pub(super) id: Uuid,
    pub(super) item_id: Uuid,
    pub(super) token: String,
    pub(super) public: bool,
    pub(super) revision: i64,
    pub(super) updated_at: i64,
    pub(super) expires_at: Option<i64>,
}

#[derive(Serialize)]
pub struct ListOut {
    pub(super) shares: Vec<ShareSummary>,
}

pub(super) async fn grants_for(db: &PgPool, share_id: Uuid) -> Result<Vec<GrantOut>, ApiError> {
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

pub(super) fn into_out(row: ShareRow, grants: Vec<GrantOut>) -> ShareOut {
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
