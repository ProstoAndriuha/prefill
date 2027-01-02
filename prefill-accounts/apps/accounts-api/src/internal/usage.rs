use super::*;

// ── usage ───────────────────────────────────────────────────────────────

pub(super) fn valid_app(app: &str) -> bool {
    !app.is_empty() && app.len() <= 32 && app.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

#[derive(Deserialize)]
pub struct Adjust {
    pub(super) user_id: Uuid,
    /// Which product the bytes belong to, e.g. `notes`.
    pub(super) app: String,
    /// Bytes to add (positive, checked against the plan) or give back (negative, always allowed).
    pub(super) delta: i64,
    /// Chosen by the product for this change. A retry with the same id is counted once.
    pub(super) op_id: Uuid,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct UsageOut {
    /// This person's total across every app, after the change.
    pub(crate) used: i64,
    pub(crate) limit: i64,
    /// This app's share, after the change.
    pub(crate) app_used: i64,
}

/// What `adjust` decided, before anything is written. Pure, so the rules are easy to test.
#[derive(Debug, PartialEq)]
pub(crate) enum Decision {
    /// Store the app's new total.
    Apply(i64),
    /// Over the plan: nothing changes.
    Full,
}

/// Growing is refused when it would take the total past the limit; shrinking is always allowed
/// (someone over their limit after a downgrade must be able to delete), and never goes below 0.
pub(crate) fn decide(total: i64, app_used: i64, limit: i64, delta: i64) -> Decision {
    if delta > 0 && total.checked_add(delta).is_none_or(|t| t > limit) {
        return Decision::Full;
    }
    Decision::Apply(app_used.saturating_add(delta).max(0))
}

/// Reserve or give back storage. The person's row is locked for the whole change, so writes from
/// several apps or devices at once are applied one after another and the limit holds exactly.
pub async fn adjust(State(state): State<AppState>, headers: HeaderMap, Json(req): Json<Adjust>) -> Result<Json<UsageOut>, ApiError> {
    if !allowed(&state, &headers) {
        return Err(ApiError(StatusCode::FORBIDDEN, "forbidden"));
    }
    if !valid_app(&req.app) || req.delta.unsigned_abs() > (1u64 << 40) {
        return Err(ApiError(StatusCode::BAD_REQUEST, "invalid_request"));
    }
    let out = adjust_usage(&state.db, req.user_id, &req.app, req.delta, req.op_id).await?;
    // Saving something is using the app, also in a tab that has been open for days.
    if req.delta > 0 {
        crate::activity::record(&state.db, req.user_id, &req.app).await;
    }
    Ok(Json(out))
}

pub(crate) async fn adjust_usage(db: &sqlx::PgPool, user: Uuid, app: &str, delta: i64, op_id: Uuid) -> Result<UsageOut, ApiError> {
    let mut tx = db.begin().await.map_err(auth::db_error)?;
    let row: Option<(i64, bool)> = sqlx::query_as(
        "SELECT p.storage_limit_bytes, u.email_verified_at IS NOT NULL
         FROM users u JOIN plans p ON p.id = u.plan_id WHERE u.id = $1 FOR UPDATE OF u",
    )
    .bind(user)
    .fetch_optional(&mut *tx)
    .await
    .map_err(auth::db_error)?;
    let Some((limit, verified)) = row else { return Err(ApiError(StatusCode::NOT_FOUND, "no_user")) };
    let (total, app_used): (i64, i64) = sqlx::query_as(
        "SELECT COALESCE(sum(bytes), 0)::BIGINT, COALESCE(sum(bytes) FILTER (WHERE app = $2), 0)::BIGINT
         FROM storage_usage WHERE user_id = $1",
    )
    .bind(user)
    .bind(app)
    .fetch_one(&mut *tx)
    .await
    .map_err(auth::db_error)?;
    let seen = sqlx::query("INSERT INTO usage_ops (user_id, op_id) VALUES ($1, $2) ON CONFLICT DO NOTHING")
        .bind(user)
        .bind(op_id)
        .execute(&mut *tx)
        .await
        .map_err(auth::db_error)?
        .rows_affected()
        == 0;
    if seen {
        // A retry of a change already counted: report where things stand, change nothing.
        return Ok(UsageOut { used: total, limit, app_used });
    }
    if delta > 0 && !verified {
        return Err(ApiError(StatusCode::FORBIDDEN, "email_unverified"));
    }
    match decide(total, app_used, limit, delta) {
        Decision::Full => Err(ApiError(StatusCode::PAYLOAD_TOO_LARGE, "storage_full")),
        Decision::Apply(next) => {
            sqlx::query(
                "INSERT INTO storage_usage (user_id, app, bytes, updated_at) VALUES ($1, $2, $3, now())
                 ON CONFLICT (user_id, app) DO UPDATE SET bytes = EXCLUDED.bytes, updated_at = now()",
            )
            .bind(user)
            .bind(app)
            .bind(next)
            .execute(&mut *tx)
            .await
            .map_err(auth::db_error)?;
            tx.commit().await.map_err(auth::db_error)?;
            Ok(UsageOut { used: total - app_used + next, limit, app_used: next })
        }
    }
}
