use super::*;

#[derive(Deserialize)]
pub struct Snooze {
    /// When to remind again, in ms. The device works it out in its own time zone ("tomorrow").
    pub(super) until: i64,
}

/// A notification's snooze button: everything just sent to this person comes back at `until`.
pub async fn snooze(State(state): State<AppState>, headers: HeaderMap, Json(s): Json<Snooze>) -> Result<Json<Done>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let at = DateTime::<Utc>::from_timestamp_millis(s.until).ok_or(ApiError(StatusCode::BAD_REQUEST, "bad_time"))?;
    if at < Utc::now() || at > Utc::now() + chrono::Duration::days(8) {
        return Err(ApiError(StatusCode::BAD_REQUEST, "bad_time"));
    }
    sqlx::query(
        "UPDATE reminders
         SET snoozed_from = COALESCE(snoozed_from, fire_at),
             fire_at = $2,
             sent_at = NULL
         WHERE user_id = $1 AND sent_at > now() - interval '30 minutes'",
    )
        .bind(user.id)
        .bind(at)
        .execute(&state.db)
        .await
        .map_err(db_error)?;
    Ok(Json(Done { ok: true }))
}

#[derive(Serialize)]
pub struct Reminder {
    pub(super) record_id: Uuid,
    /// Milliseconds since the epoch.
    pub(super) fire_at: i64,
    /// Original scheduled time before snooze, if this pending reminder was snoozed.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) snoozed_from: Option<i64>,
}

/// The reminders not sent yet, so the app can tell what the server already has.
pub async fn list(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Vec<Reminder>>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let rows: Vec<(Uuid, DateTime<Utc>, Option<DateTime<Utc>>)> =
        sqlx::query_as("SELECT record_id, fire_at, snoozed_from FROM reminders WHERE user_id = $1 AND sent_at IS NULL")
            .bind(user.id)
            .fetch_all(&state.db)
            .await
            .map_err(db_error)?;
    Ok(Json(
        rows.into_iter()
            .map(|(record_id, at, snoozed_from)| Reminder {
                record_id,
                fire_at: at.timestamp_millis(),
                snoozed_from: snoozed_from.map(|t| t.timestamp_millis()),
            })
            .collect(),
    ))
}

#[derive(Deserialize)]
pub struct SetReminder {
    /// Milliseconds since the epoch, or null for no reminder.
    pub(super) fire_at: Option<i64>,
}

pub async fn set(State(state): State<AppState>, headers: HeaderMap, Path(record): Path<Uuid>, Json(body): Json<SetReminder>) -> Result<Json<Done>, ApiError> {
    let user = session_user(&state, &headers).await?;
    if !state.limits.writes.allow(&user.id.to_string()) {
        return Err(ApiError::RATE_LIMITED);
    }
    let Some(ms) = body.fire_at else {
        sqlx::query("DELETE FROM reminders WHERE user_id = $1 AND record_id = $2")
            .bind(user.id)
            .bind(record)
            .execute(&state.db)
            .await
            .map_err(db_error)?;
        return Ok(Json(Done { ok: true }));
    };
    let at = DateTime::<Utc>::from_timestamp_millis(ms).ok_or(ApiError(StatusCode::BAD_REQUEST, "bad_time"))?;
    // Only for a record this person has: nobody can park reminders on ids that aren't theirs.
    let owned: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM records WHERE user_id = $1 AND id = $2 AND NOT deleted)")
        .bind(user.id)
        .bind(record)
        .fetch_one(&state.db)
        .await
        .map_err(db_error)?;
    if !owned {
        return Err(ApiError(StatusCode::NOT_FOUND, "not_found"));
    }
    // Prune old sent history (> 7 days) so rows stay bounded while keeping recent rows for
    // snooze (30 min) and duplicate-delivery protection. Only pending rows count against quota.
    sqlx::query("DELETE FROM reminders WHERE user_id = $1 AND sent_at < now() - interval '7 days'")
        .bind(user.id)
        .execute(&state.db)
        .await
        .map_err(db_error)?;
    let count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM reminders WHERE user_id = $1 AND record_id <> $2 AND sent_at IS NULL",
    )
        .bind(user.id)
        .bind(record)
        .fetch_one(&state.db)
        .await
        .map_err(db_error)?;
    if count >= MAX_REMINDERS {
        return Err(ApiError(StatusCode::UNPROCESSABLE_ENTITY, "too_many_reminders"));
    }
    // A new time means it hasn't been sent yet and replaces any active snooze;
    // the same time again leaves a sent or snoozed reminder as it is.
    sqlx::query(
        "INSERT INTO reminders (user_id, record_id, fire_at, snoozed_from) VALUES ($1, $2, $3, NULL)
         ON CONFLICT (user_id, record_id) DO UPDATE SET fire_at = $3,
             sent_at = CASE WHEN reminders.fire_at = $3 THEN reminders.sent_at ELSE NULL END,
             snoozed_from = CASE WHEN reminders.fire_at = $3 THEN reminders.snoozed_from ELSE NULL END",
    )
    .bind(user.id)
    .bind(record)
    .bind(at)
    .execute(&state.db)
    .await
    .map_err(db_error)?;
    Ok(Json(Done { ok: true }))
}
