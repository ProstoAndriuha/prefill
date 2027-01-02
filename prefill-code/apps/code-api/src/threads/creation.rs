use super::*;

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct ThreadRow {
    pub id: Uuid,
    pub repo_id: Option<Uuid>,
    pub title: String,
    #[serde(skip)]
    #[sqlx(default)]
    pub(super) first_prompt: Option<serde_json::Value>,
    pub base_branch: String,
    pub branch_name: Option<String>,
    pub runner_mode: String,
    pub sandbox_state: String,
    #[sqlx(default)]
    pub compute_weight: Option<i64>,
    #[sqlx(default)]
    pub has_cloud_disk: bool,
    pub compute_expires_at: Option<DateTime<Utc>>,
    #[sqlx(default)]
    pub compute_auto_delete: bool,
    pub runner_id: Option<Uuid>,
    pub agent_state: String,
    pub provider: String,
    pub model: String,
    pub reasoning_effort: String,
    pub permission_mode: String,
    pub pr_url: Option<String>,
    pub pr_number: Option<i32>,
    pub total_input_tok: i64,
    pub total_output_tok: i64,
    pub total_cache_tok: i64,
    pub sandbox_active_s: i64,
    pub last_active_at: DateTime<Utc>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct ListQuery {
    pub repo_id: Option<Uuid>,
    pub limit: Option<i64>,
    pub before: Option<DateTime<Utc>>,
    pub before_id: Option<Uuid>,
}

#[derive(Debug, Deserialize)]
pub struct CreateThreadBody {
    pub repo_id: Option<Uuid>,
    pub title: Option<String>,
    pub base_branch: Option<String>,
    pub runner_mode: Option<String>,
    pub runner_id: Option<Uuid>,
    pub provider: Option<String>,
    pub model: Option<String>,
    pub reasoning_effort: Option<String>,
    pub permission_mode: Option<String>,
    pub compute_weight: Option<i64>,
    pub compute_auto_delete: Option<bool>,
}

pub(crate) fn valid_model_id(model: &str) -> bool {
    !model.is_empty()
        && model.len() <= 200
        && model.bytes().all(|c| {
            c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_' | b'-' | b'/' | b':' | b'@' | b'+')
        })
}

pub(crate) fn valid_reasoning_effort(effort: &str) -> bool {
    matches!(effort, "off" | "low" | "medium" | "high" | "xhigh" | "max")
}

pub async fn list(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<ListQuery>,
) -> Result<Json<Vec<ThreadRow>>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let limit = q.limit.unwrap_or(50).clamp(1, 200);
    if q.before.is_some() != q.before_id.is_some() {
        return Err(ApiError::BAD_REQUEST);
    }
    let mut rows = sqlx::query_as::<_, ThreadRow>(
        "SELECT id, repo_id, title,
                CASE WHEN title = '' THEN (
                    SELECT payload FROM thread_events
                    WHERE thread_id = threads.id AND kind = 'user_prompt'
                    ORDER BY seq LIMIT 1
                ) END AS first_prompt, base_branch, branch_name, runner_mode, sandbox_state, compute_auto_delete,
                COALESCE((SELECT weight FROM prefill_compute.disks WHERE app='code' AND resource_id=threads.id),compute_requested_weight) AS compute_weight,
                EXISTS(SELECT 1 FROM prefill_compute.disks WHERE app='code' AND resource_id=threads.id AND user_id=threads.user_id) AS has_cloud_disk,
                (SELECT expires_at FROM prefill_compute.disks WHERE app='code' AND resource_id=threads.id) AS compute_expires_at,
                runner_id, agent_state, provider, model, reasoning_effort, permission_mode,
                pr_url, pr_number, total_input_tok, total_output_tok, total_cache_tok,
                sandbox_active_s, last_active_at, created_at, updated_at
         FROM threads
         WHERE user_id = $1 AND ($2::uuid IS NULL OR repo_id = $2)
           AND ($4::timestamptz IS NULL OR (updated_at, id) < ($4, $5::uuid))
         ORDER BY updated_at DESC, id DESC
         LIMIT $3",
    )
    .bind(user.id)
    .bind(q.repo_id)
    .bind(limit)
    .bind(q.before)
    .bind(q.before_id)
    .fetch_all(&state.db)
    .await
    .map_err(db_error)?;
    for row in &mut rows {
        row.resolve_title(&state.vault, user.id);
    }
    Ok(Json(rows))
}

pub async fn create(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<CreateThreadBody>,
) -> Result<(StatusCode, Json<ThreadRow>), ApiError> {
    let user = session_user(&state, &headers).await?;
    let weight = body.compute_weight.unwrap_or(1);
    let max_weight = prefill_compute::Limits::for_plan(&user.plan).max_weight;
    if !matches!(weight, 1 | 2 | 4) || weight > max_weight {
        return Err(ApiError(StatusCode::CONFLICT, "compute_size_unavailable"));
    }
    let runner_mode = body.runner_mode.as_deref().unwrap_or("agent37");
    if runner_mode != "agent37" || body.runner_id.is_some() {
        return Err(ApiError::BAD_REQUEST);
    }
    let title = body
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or_default();
    let base_branch = body.base_branch.as_deref().unwrap_or("main");
    let provider = body.provider.as_deref().unwrap_or("anthropic");
    let model = body.model.as_deref().unwrap_or("claude-sonnet-4-5");
    let reasoning_effort = body.reasoning_effort.as_deref().unwrap_or("low");
    if !valid_model_id(model) || !valid_reasoning_effort(reasoning_effort) {
        return Err(ApiError::BAD_REQUEST);
    }
    if matches!(reasoning_effort, "xhigh" | "max") {
        if !crate::model_catalog::supports_effort(provider, model, reasoning_effort).await?
        {
            return Err(ApiError::BAD_REQUEST);
        }
    }
    let permission_mode = body.permission_mode.as_deref().unwrap_or("auto");
    let id = Uuid::new_v4();
    let short_id = &id.simple().to_string()[..8];
    let branch_name = format!("ruy/{short_id}");

    let mut row = sqlx::query_as::<_, ThreadRow>(
        "INSERT INTO threads (
            id, user_id, repo_id, title, base_branch, branch_name, runner_mode,
            sandbox_provider, runner_id, provider, model, reasoning_effort, permission_mode, compute_requested_weight, compute_auto_delete
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
         RETURNING id, repo_id, title, base_branch, branch_name, runner_mode, sandbox_state,
                   false AS has_cloud_disk, NULL::timestamptz AS compute_expires_at,
                   compute_requested_weight AS compute_weight, compute_auto_delete, runner_id, agent_state, provider, model, reasoning_effort, permission_mode,
                   pr_url, pr_number, total_input_tok, total_output_tok, total_cache_tok,
                   sandbox_active_s, last_active_at, created_at, updated_at",
    )
    .bind(id)
    .bind(user.id)
    .bind(body.repo_id)
    .bind(title)
    .bind(base_branch)
    .bind(&branch_name)
    .bind(runner_mode)
    .bind("agent37")
    .bind(body.runner_id)
    .bind(provider)
    .bind(model)
    .bind(reasoning_effort)
    .bind(permission_mode)
    .bind(weight)
    .bind(body.compute_auto_delete.unwrap_or(false))
    .fetch_one(&state.db)
    .await
    .map_err(db_error)?;
    row.resolve_title(&state.vault, user.id);
    Ok((StatusCode::CREATED, Json(row)))
}
