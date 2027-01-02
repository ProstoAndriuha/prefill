use super::*;

#[derive(Debug, Deserialize)]
pub struct ReplayQuery {
    pub after_seq: Option<i64>,
    #[serde(default)]
    pub batch_replay: bool,
}

#[derive(sqlx::FromRow)]
pub(super) struct PersistedEvent {
    pub(super) seq: i64,
    pub(super) kind: String,
    pub(super) payload: Value,
}

/// Browser client WebSocket (`GET /code/api/ws/threads/{id}?after_seq=0`).
pub async fn ws_thread(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(thread_id): Path<Uuid>,
    Query(q): Query<ReplayQuery>,
    ws: WebSocketUpgrade,
) -> Result<impl IntoResponse, ApiError> {
    let user = session_user(&state, &headers).await?;
    let owned: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM threads WHERE id = $1 AND user_id = $2)",
    )
    .bind(thread_id)
    .bind(user.id)
    .fetch_one(&state.db)
    .await
    .map_err(db_error)?;
    if !owned {
        return Err(ApiError::NOT_FOUND);
    }

    let after_seq = q.after_seq.unwrap_or(0);
    Ok(ws.on_upgrade(move |socket| handle_browser_ws(state, user.id, thread_id, after_seq, q.batch_replay, socket)))
}

// Keep raw provider reasoning out of durable history and browser streams.
// Unknown event kinds are excluded so future reasoning event formats cannot
// silently become visible or persisted.
pub(super) fn browser_safe_event_kind(kind: &str) -> bool {
    BROWSER_SAFE_KINDS.contains(&kind)
}

pub(super) const BROWSER_SAFE_KINDS: &[&str] = &[
    "user_prompt", "state_changed", "text_delta", "tool_start",
    "tool_output_delta", "approval_required", "tool_finished", "turn_finished",
    "compacted", "rewound", "steer_applied", "error", "done",
];

pub(super) fn browser_event(
    state: &AppState,
    user_id: Uuid,
    thread_id: Uuid,
    row: PersistedEvent,
) -> Result<Option<BroadcastEvent>, ApiError> {
    if !browser_safe_event_kind(&row.kind) {
        return Ok(None);
    }
    let payload = if row.kind == "user_prompt" {
        open_prompt(&state.vault, user_id, thread_id, &row.payload)?
    } else {
        row.payload
    };
    Ok(Some(BroadcastEvent { seq: row.seq, kind: row.kind, payload }))
}

pub(super) async fn require_thread_owner(state: &AppState, headers: &HeaderMap, thread_id: Uuid) -> Result<Uuid, ApiError> {
    let user = session_user(state, headers).await?;
    let owned: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM threads WHERE id = $1 AND user_id = $2)",
    )
    .bind(thread_id).bind(user.id)
    .fetch_one(&state.db).await.map_err(db_error)?;
    if !owned { return Err(ApiError::NOT_FOUND); }
    Ok(user.id)
}

#[derive(Debug, Deserialize)]
pub struct HistoryQuery {
    pub(super) before_seq: Option<i64>,
    pub(super) limit: Option<u32>,
}

#[derive(Serialize)]
pub(super) struct HistoryPage {
    pub(super) events: Vec<BroadcastEvent>,
    pub(super) has_more: bool,
    pub(super) next_before_seq: Option<i64>,
    pub(super) last_seq: i64,
}

/// Return a chronological page ending before the exclusive cursor.
pub async fn thread_events(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(thread_id): Path<Uuid>,
    Query(query): Query<HistoryQuery>,
) -> Result<Response, ApiError> {
    let started = std::time::Instant::now();
    let user = session_user(&state, &headers).await?;
    let auth_done = std::time::Instant::now();
    let user_id = user.id;
    let limit = query.limit.unwrap_or(100).clamp(1, 500) as usize;
    // Verify ownership and capture the high-water mark in one statement.
    let last_seq: i64 = sqlx::query_scalar(
        "SELECT COALESCE((SELECT MAX(seq) FROM thread_events WHERE thread_id = threads.id), 0)
         FROM threads WHERE id = $1 AND user_id = $2",
    ).bind(thread_id).bind(user_id).fetch_optional(&state.db).await.map_err(db_error)?
        .ok_or(ApiError::NOT_FOUND)?;
    // A single upper bound lets PostgreSQL use the (thread_id, seq) index
    // for both initial and older pages.
    let upper_seq = query.before_seq.map_or(last_seq, |before| last_seq.min(before.saturating_sub(1)));
    let mut rows = sqlx::query_as::<_, PersistedEvent>(
        "SELECT seq, kind, payload FROM thread_events
         WHERE thread_id = $1 AND seq <= $2 AND kind = ANY($3)
         ORDER BY seq DESC LIMIT $4",
    )
    .bind(thread_id).bind(upper_seq)
    .bind(BROWSER_SAFE_KINDS).bind((limit + 1) as i64)
    .fetch_all(&state.db).await.map_err(db_error)?;
    let db_done = std::time::Instant::now();
    let has_more = rows.len() > limit;
    rows.truncate(limit);
    rows.reverse();
    let next_before_seq = if has_more { rows.first().map(|row| row.seq) } else { None };
    let mut events = Vec::with_capacity(rows.len());
    for row in rows {
        if let Some(event) = browser_event(&state, user_id, thread_id, row).map_err(|_| ApiError::SERVER)? {
            events.push(event);
        }
    }
    let body = serde_json::to_vec(&HistoryPage {
        events, has_more, next_before_seq, last_seq,
    }).map_err(|_| ApiError::SERVER)?;
    let finished = std::time::Instant::now();
    let millis = |duration: Duration| duration.as_secs_f64() * 1000.0;
    let timing = format!("auth;dur={:.2}, db;dur={:.2}, process;dur={:.2}, app;dur={:.2}",
        millis(auth_done - started), millis(db_done - auth_done),
        millis(finished - db_done), millis(finished - started));
    Ok(([
        (header::CACHE_CONTROL, "no-store"),
        (header::CONTENT_TYPE, "application/json"),
        (header::HeaderName::from_static("server-timing"), timing.as_str()),
    ], body).into_response())
}
