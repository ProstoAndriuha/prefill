use super::*;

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
