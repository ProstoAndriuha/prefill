use super::*;

// The account service compares the complete inventory with its ledger before
// selecting an item. A pending upload deliberately prevents that match.
#[derive(Serialize, Deserialize, sqlx::FromRow, PartialEq)]
pub struct Candidate {
    pub(super) id: Uuid,
    pub(super) class: i16,
    pub(super) created: i64,
    pub(super) token: i32,
    pub(super) bytes: i64,
    pub(super) external: bool,
}

pub(super) const INVENTORY: &str = "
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
    pub(super) user_id: Uuid,
    pub(super) item: Candidate,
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
