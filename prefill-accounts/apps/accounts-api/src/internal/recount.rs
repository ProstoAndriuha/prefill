use super::*;

#[derive(Deserialize)]
pub struct Recount {
    pub(super) app: String,
    /// What the product really stores for each person it counted, in bytes. A person it stores
    /// nothing for can be sent as 0 or left out.
    pub(super) totals: Vec<RecountRow>,
}

#[derive(Deserialize)]
pub struct RecountRow {
    pub(super) user_id: Uuid,
    pub(super) bytes: i64,
}

#[derive(Serialize)]
pub struct RecountOut {
    /// People whose count was wrong and is now fixed.
    pub(crate) fixed: u64,
    /// People left alone because their count changed in the last few minutes; the next recount
    /// looks again.
    pub(crate) busy: u64,
}

/// How long after a reservation a recount leaves that count alone.
pub(super) const RECOUNT_QUIET: &str = "10 minutes";

/// A product's own recount, which replaces its share for each person named. This is what fixes
/// drift, such as bytes reserved by a request that then crashed before writing. A count changed
/// in the last few minutes is left alone, because the product may have counted a moment before
/// one of its own writes landed. Never refused for being over the limit: the recount is what is
/// really stored.
pub async fn recount(State(state): State<AppState>, headers: HeaderMap, Json(req): Json<Recount>) -> Result<Json<RecountOut>, ApiError> {
    if !allowed(&state, &headers) {
        return Err(ApiError(StatusCode::FORBIDDEN, "forbidden"));
    }
    if !valid_app(&req.app) || req.totals.len() > 10_000 || req.totals.iter().any(|r| r.bytes < 0) {
        return Err(ApiError(StatusCode::BAD_REQUEST, "invalid_request"));
    }
    let rows: Vec<(Uuid, i64)> = req.totals.iter().map(|r| (r.user_id, r.bytes)).collect();
    apply_recount(&state.db, &req.app, &rows).await.map(Json)
}

pub(crate) async fn apply_recount(db: &sqlx::PgPool, app: &str, rows: &[(Uuid, i64)]) -> Result<RecountOut, ApiError> {
    let (mut fixed, mut busy) = (0, 0);
    for &(user_id, bytes) in rows {
        let mut tx = db.begin().await.map_err(auth::db_error)?;
        let exists: Option<Uuid> = sqlx::query_scalar("SELECT id FROM users WHERE id = $1 FOR UPDATE")
            .bind(user_id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(auth::db_error)?;
        if exists.is_none() {
            continue;
        }
        let was: Option<(i64, bool)> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
            "SELECT bytes, updated_at > now() - interval '{RECOUNT_QUIET}' FROM storage_usage WHERE user_id = $1 AND app = $2"
        )))
        .bind(user_id)
        .bind(app)
        .fetch_optional(&mut *tx)
        .await
        .map_err(auth::db_error)?;
        let (was, recent) = was.unwrap_or((0, false));
        if was != bytes && recent {
            busy += 1;
        } else if was != bytes {
            tracing::warn!(user = %user_id, app = %app, was, now = bytes, "storage count drifted; fixed");
            sqlx::query(
                "INSERT INTO storage_usage (user_id, app, bytes) VALUES ($1, $2, $3)
                 ON CONFLICT (user_id, app) DO UPDATE SET bytes = EXCLUDED.bytes",
            )
            .bind(user_id)
            .bind(app)
            .bind(bytes)
            .execute(&mut *tx)
            .await
            .map_err(auth::db_error)?;
            fixed += 1;
        }
        tx.commit().await.map_err(auth::db_error)?;
    }
    Ok(RecountOut { fixed, busy })
}

/// Forget retry ids older than a week; a product never retries that late.
pub async fn prune_usage_ops(db: &sqlx::PgPool) -> anyhow::Result<u64> {
    Ok(sqlx::query("DELETE FROM usage_ops WHERE created_at < now() - interval '7 days'").execute(db).await?.rows_affected())
}
