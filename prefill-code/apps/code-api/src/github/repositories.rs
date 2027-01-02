use super::*;

pub(crate) fn valid_repo_name(name: &str) -> bool {
    let Some((owner, repo)) = name.split_once('/') else {
        return false;
    };
    let valid = |part: &str| {
        !part.is_empty()
            && part != "."
            && part != ".."
            && part
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
    };
    name.len() <= 200 && valid(owner) && valid(repo)
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct RepoRow {
    pub id: Uuid,
    pub github_repo_id: i64,
    pub full_name: String,
    pub default_branch: String,
    pub private: bool,
    pub setup_script: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct UpsertRepoBody {
    pub github_repo_id: i64,
    pub full_name: String,
    pub default_branch: Option<String>,
    pub private: Option<bool>,
    pub setup_script: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateRepoBody {
    pub setup_script: Option<String>,
    pub env_vars: Option<serde_json::Map<String, Value>>,
}

#[derive(Debug, Deserialize)]
pub struct CreatePrBody {
    pub title: String,
    pub body: Option<String>,
    pub commit_message: Option<String>,
    pub github_token: Option<String>,
    pub draft: Option<bool>,
}

pub async fn list_repos(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<RepoRow>>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let rows = sqlx::query_as::<_, RepoRow>(
        "SELECT id, github_repo_id, full_name, default_branch, private, setup_script, created_at, updated_at
         FROM repos
         WHERE user_id = $1
         ORDER BY full_name ASC",
    )
    .bind(user.id)
    .fetch_all(&state.db)
    .await
    .map_err(db_error)?;
    Ok(Json(rows))
}

pub async fn upsert_repo(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<UpsertRepoBody>,
) -> Result<(StatusCode, Json<RepoRow>), ApiError> {
    let user = session_user(&state, &headers).await?;
    let mut full_name = body.full_name.trim().to_owned();
    let mut repo_id = body.github_repo_id;
    let mut default_branch = body.default_branch.clone().unwrap_or_else(|| "main".into());
    let mut private = body.private.unwrap_or(true);
    if !valid_repo_name(&full_name) {
        return Err(ApiError::BAD_REQUEST);
    }
    // Connected users can register only repositories GitHub confirms they can access.
    // Resolve manual IDs and metadata from GitHub rather than trusting browser input.
    if let Some(repos) = crate::github_app::accessible(&state, user.id).await? {
        let repo = repos.iter().find(|r| r.full_name.eq_ignore_ascii_case(&full_name))
            .ok_or(ApiError(StatusCode::FORBIDDEN, "github_repository_inaccessible"))?;
        full_name = repo.full_name.clone();
        repo_id = repo.github_repo_id;
        default_branch = repo.default_branch.clone();
        private = repo.private;
    }
    let row = sqlx::query_as::<_, RepoRow>(
        "INSERT INTO repos (user_id, github_repo_id, full_name, default_branch, private, setup_script)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (user_id, github_repo_id)
         DO UPDATE SET
            full_name = EXCLUDED.full_name,
            default_branch = EXCLUDED.default_branch,
            private = EXCLUDED.private,
            setup_script = COALESCE(EXCLUDED.setup_script, repos.setup_script),
            updated_at = now()
         RETURNING id, github_repo_id, full_name, default_branch, private, setup_script, created_at, updated_at",
    )
    .bind(user.id)
    .bind(repo_id)
    .bind(&full_name)
    .bind(&default_branch)
    .bind(private)
    .bind(body.setup_script.as_deref())
    .fetch_one(&state.db)
    .await
    .map_err(db_error)?;
    Ok((StatusCode::CREATED, Json(row)))
}

pub async fn update_repo(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(body): Json<UpdateRepoBody>,
) -> Result<Json<RepoRow>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let (env_ct, env_nonce) = match body.env_vars {
        Some(map) => {
            let bytes = serde_json::to_vec(&map).map_err(|_| ApiError::BAD_REQUEST)?;
            let (ct, nonce) = state.vault.encrypt(user.id, &bytes)?;
            (Some(ct), Some(nonce))
        }
        None => (None, None),
    };
    let row = sqlx::query_as::<_, RepoRow>(
        "UPDATE repos
         SET setup_script = COALESCE($1, setup_script),
             env_ciphertext = COALESCE($2, env_ciphertext),
             env_nonce = COALESCE($3, env_nonce),
             updated_at = now()
         WHERE id = $4 AND user_id = $5
         RETURNING id, github_repo_id, full_name, default_branch, private, setup_script, created_at, updated_at",
    )
    .bind(body.setup_script.as_deref())
    .bind(env_ct)
    .bind(env_nonce)
    .bind(id)
    .bind(user.id)
    .fetch_optional(&state.db)
    .await
    .map_err(db_error)?
    .ok_or(ApiError::NOT_FOUND)?;
    Ok(Json(row))
}

/// Remove a saved project once all of its threads have been deleted.
pub async fn delete_repo(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    let user = session_user(&state, &headers).await?;
    let mut tx = state.db.begin().await.map_err(db_error)?;
    let found: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM repos WHERE id=$1 AND user_id=$2 FOR UPDATE",
    )
    .bind(id)
    .bind(user.id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(db_error)?;
    if found.is_none() {
        return Err(ApiError::NOT_FOUND);
    }
    let linked: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM threads WHERE repo_id=$1)")
        .bind(id)
        .fetch_one(&mut *tx)
        .await
        .map_err(db_error)?;
    if linked {
        return Err(ApiError(StatusCode::CONFLICT, "project_has_threads"));
    }
    sqlx::query("DELETE FROM repos WHERE id=$1 AND user_id=$2")
        .bind(id)
        .bind(user.id)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    tx.commit().await.map_err(db_error)?;
    Ok(StatusCode::NO_CONTENT)
}
