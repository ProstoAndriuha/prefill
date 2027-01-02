use super::*;

#[derive(Serialize)]
pub struct Key {
    pub(super) public_key: String,
}

pub async fn key(State(state): State<AppState>) -> Result<Json<Key>, ApiError> {
    match &state.push {
        Some(p) => Ok(Json(Key { public_key: p.public.clone() })),
        None => Err(ApiError(StatusCode::NOT_FOUND, "push_off")),
    }
}

#[derive(Deserialize)]
pub struct Subscription {
    pub(super) endpoint: String,
    /// What the browser calls itself, e.g. "Firefox on macOS". Shown in settings only.
    #[serde(default)]
    pub(super) label: String,
}

pub(super) fn clean_label(s: &str) -> String {
    s.chars().filter(|c| !c.is_control()).take(60).collect::<String>().trim().to_string()
}

#[derive(Serialize)]
pub struct Done {
    pub(super) ok: bool,
}

pub async fn subscribe(State(state): State<AppState>, headers: HeaderMap, Json(sub): Json<Subscription>) -> Result<Json<Done>, ApiError> {
    let user = session_user(&state, &headers).await?;
    if !allowed_endpoint(&sub.endpoint) {
        return Err(ApiError(StatusCode::BAD_REQUEST, "bad_endpoint"));
    }
    let mut tx = state.db.begin().await.map_err(db_error)?;
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM push_subscriptions WHERE user_id = $1 AND endpoint <> $2")
        .bind(user.id)
        .bind(&sub.endpoint)
        .fetch_one(&mut *tx)
        .await
        .map_err(db_error)?;
    if count >= MAX_DEVICES {
        // The oldest device makes room: a browser that was cleared never says goodbye.
        sqlx::query("DELETE FROM push_subscriptions WHERE endpoint = (SELECT endpoint FROM push_subscriptions WHERE user_id = $1 ORDER BY created_at LIMIT 1)")
            .bind(user.id)
            .execute(&mut *tx)
            .await
            .map_err(db_error)?;
    }
    // An endpoint belongs to one browser: if another account had it, it moves to this one.
    // Re-registering the same browser keeps its pause and history, unless it changed hands.
    sqlx::query(
        "INSERT INTO push_subscriptions (endpoint, user_id, label) VALUES ($1, $2, $3)
         ON CONFLICT (endpoint) DO UPDATE SET label = $3,
             paused = CASE WHEN push_subscriptions.user_id = $2 THEN push_subscriptions.paused ELSE false END,
             created_at = CASE WHEN push_subscriptions.user_id = $2 THEN push_subscriptions.created_at ELSE now() END,
             user_id = $2",
    )
        .bind(&sub.endpoint)
        .bind(user.id)
        .bind(clean_label(&sub.label))
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    tx.commit().await.map_err(db_error)?;
    Ok(Json(Done { ok: true }))
}

#[derive(Deserialize)]
pub struct EndpointQuery {
    pub(super) endpoint: String,
}

pub async fn unsubscribe(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<EndpointQuery>) -> Result<Json<Done>, ApiError> {
    let user = session_user(&state, &headers).await?;
    sqlx::query("DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2")
        .bind(user.id)
        .bind(&q.endpoint)
        .execute(&state.db)
        .await
        .map_err(db_error)?;
    Ok(Json(Done { ok: true }))
}

#[derive(Serialize)]
pub struct Device {
    pub(super) id: Uuid,
    pub(super) endpoint: String,
    pub(super) label: String,
    pub(super) paused: bool,
    pub(super) created_at: i64,
    pub(super) last_sent_at: Option<i64>,
}

/// This person's devices that get reminders.
pub async fn devices(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Vec<Device>>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let rows: Vec<(Uuid, String, String, bool, DateTime<Utc>, Option<DateTime<Utc>>)> = sqlx::query_as(
        "SELECT id, endpoint, label, paused, created_at, last_sent_at FROM push_subscriptions WHERE user_id = $1 ORDER BY created_at",
    )
    .bind(user.id)
    .fetch_all(&state.db)
    .await
    .map_err(db_error)?;
    Ok(Json(
        rows.into_iter()
            .map(|(id, endpoint, label, paused, created, sent)| Device { id, endpoint, label, paused, created_at: created.timestamp_millis(), last_sent_at: sent.map(|t| t.timestamp_millis()) })
            .collect(),
    ))
}

#[derive(Deserialize)]
pub struct DevicePatch {
    pub(super) paused: bool,
}

pub async fn pause_device(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(p): Json<DevicePatch>) -> Result<Json<Done>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let n = sqlx::query("UPDATE push_subscriptions SET paused = $3 WHERE user_id = $1 AND id = $2")
        .bind(user.id)
        .bind(id)
        .bind(p.paused)
        .execute(&state.db)
        .await
        .map_err(db_error)?
        .rows_affected();
    if n == 0 {
        return Err(ApiError(StatusCode::NOT_FOUND, "not_found"));
    }
    Ok(Json(Done { ok: true }))
}

pub async fn remove_device(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> Result<Json<Done>, ApiError> {
    let user = session_user(&state, &headers).await?;
    sqlx::query("DELETE FROM push_subscriptions WHERE user_id = $1 AND id = $2")
        .bind(user.id)
        .bind(id)
        .execute(&state.db)
        .await
        .map_err(db_error)?;
    Ok(Json(Done { ok: true }))
}

/// "Send a test": a push to every device that isn't paused, right now.
pub async fn test_push(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Sent>, ApiError> {
    let user = session_user(&state, &headers).await?;
    if !state.limits.writes.allow(&format!("push-test:{}", user.id)) {
        return Err(ApiError::RATE_LIMITED);
    }
    let Some(push) = &state.push else { return Err(ApiError(StatusCode::NOT_FOUND, "push_off")) };
    let report = push_user(&state, push, user.id).await.map_err(|e| {
        tracing::error!(error = %e, "test push failed");
        ApiError::SERVER
    })?;
    Ok(Json(report))
}
