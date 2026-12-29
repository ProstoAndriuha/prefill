use axum::{extract::State, http::HeaderMap, Json};
use serde::Serialize;

use crate::{
    accounts::{db_error, session_user},
    util::ApiError,
    AppState,
};

#[derive(Debug, Serialize)]
pub struct UsageSummary {
    pub balance_micros: i64,
    pub total_input_tok: i64,
    pub total_output_tok: i64,
    pub total_cache_tok: i64,
    pub sandbox_active_s: i64,
}

pub async fn summary(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<UsageSummary>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let balance_micros: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(amount_micros), 0)::bigint FROM credit_ledger WHERE user_id = $1",
    )
    .bind(user.id)
    .fetch_one(&state.db)
    .await
    .map_err(db_error)?;

    let (total_input_tok, total_output_tok, total_cache_tok, sandbox_active_s): (
        i64,
        i64,
        i64,
        i64,
    ) = sqlx::query_as(
        "SELECT COALESCE(SUM(total_input_tok), 0)::bigint,
                COALESCE(SUM(total_output_tok), 0)::bigint,
                COALESCE(SUM(total_cache_tok), 0)::bigint,
                COALESCE(SUM(sandbox_active_s), 0)::bigint
         FROM threads
         WHERE user_id = $1",
    )
    .bind(user.id)
    .fetch_one(&state.db)
    .await
    .map_err(db_error)?;

    Ok(Json(UsageSummary {
        balance_micros,
        total_input_tok,
        total_output_tok,
        total_cache_tok,
        sandbox_active_s,
    }))
}

pub async fn compute(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<prefill_compute::Usage>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let usage = prefill_compute::usage(&state.db, user.id, &user.plan)
        .await
        .map_err(|e| {
            tracing::error!(?e, "compute usage failed");
            ApiError::SERVER
        })?;
    Ok(Json(usage))
}
