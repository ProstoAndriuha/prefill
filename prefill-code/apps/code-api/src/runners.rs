use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use chrono::{DateTime, Utc};
use rand_core::{OsRng, RngCore};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::{
    accounts::{db_error, session_user},
    util::ApiError,
    AppState,
};

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct RunnerRow {
    pub id: Uuid,
    pub name: String,
    pub status: String,
    pub os_arch: Option<String>,
    pub ruy_version: Option<String>,
    pub last_seen_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateRunnerBody {
    pub name: String,
}

#[derive(Debug, Serialize)]
pub struct CreatedRunner {
    pub runner: RunnerRow,
    pub token: String,
}

pub fn hash_token(token: &str) -> Vec<u8> {
    Sha256::digest(token.as_bytes()).to_vec()
}

pub async fn list(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<RunnerRow>>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let rows = sqlx::query_as::<_, RunnerRow>(
        "SELECT id, name, status, os_arch, ruy_version, last_seen_at, created_at
         FROM runners
         WHERE user_id = $1
         ORDER BY created_at DESC",
    )
    .bind(user.id)
    .fetch_all(&state.db)
    .await
    .map_err(db_error)?;
    Ok(Json(rows))
}

pub async fn create(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<CreateRunnerBody>,
) -> Result<(StatusCode, Json<CreatedRunner>), ApiError> {
    let user = session_user(&state, &headers).await?;
    let name = body.name.trim();
    if name.is_empty() || name.len() > 80 {
        return Err(ApiError::BAD_REQUEST);
    }
    let mut raw = [0u8; 32];
    OsRng.fill_bytes(&mut raw);
    let token = format!("ruy_rk_{}", URL_SAFE_NO_PAD.encode(raw));
    let token_hash = hash_token(&token);

    let runner = sqlx::query_as::<_, RunnerRow>(
        "INSERT INTO runners (user_id, name, token_hash)
         VALUES ($1, $2, $3)
         RETURNING id, name, status, os_arch, ruy_version, last_seen_at, created_at",
    )
    .bind(user.id)
    .bind(name)
    .bind(&token_hash)
    .fetch_one(&state.db)
    .await
    .map_err(db_error)?;

    Ok((StatusCode::CREATED, Json(CreatedRunner { runner, token })))
}

pub async fn delete(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    let user = session_user(&state, &headers).await?;
    let res = sqlx::query("DELETE FROM runners WHERE id = $1 AND user_id = $2")
        .bind(id)
        .bind(user.id)
        .execute(&state.db)
        .await
        .map_err(db_error)?;
    if res.rows_affected() == 0 {
        return Err(ApiError::NOT_FOUND);
    }
    Ok(StatusCode::NO_CONTENT)
}
