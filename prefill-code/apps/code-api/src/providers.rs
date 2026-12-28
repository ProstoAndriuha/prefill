use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    accounts::{db_error, session_user},
    util::ApiError,
    AppState,
};

const ALLOWED_PROVIDERS: &[&str] = &[
    "anthropic",
    "openai",
    "gemini",
    "mistral",
    "openrouter",
    "vercel",
    "cloudflare",
    "deepseek",
    "xai",
    "opencode",
    "opencode-go",
    "custom",
    "github",
];

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct ProviderRow {
    pub id: Uuid,
    pub provider: String,
    pub label: String,
    pub base_url: Option<String>,
    pub default_model: Option<String>,
    pub is_default: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct UpsertProviderBody {
    pub provider: String,
    pub label: Option<String>,
    pub api_key: String,
    pub base_url: Option<String>,
    pub default_model: Option<String>,
    pub is_default: Option<bool>,
}

pub struct ResolvedUpstream {
    pub provider: String,
    pub base_url: String,
    pub api_key: String,
    pub is_byok: bool,
}

pub fn default_base_url(provider: &str) -> &'static str {
    match provider {
        "anthropic" => "https://api.anthropic.com/v1",
        "openai" => "https://api.openai.com/v1",
        "gemini" => "https://generativelanguage.googleapis.com/v1beta/openai",
        "mistral" => "https://api.mistral.ai/v1",
        "openrouter" => "https://openrouter.ai/api/v1",
        "vercel" => "https://ai-gateway.vercel.sh/v1",
        "cloudflare" => "https://gateway.ai.cloudflare.com/v1",
        "deepseek" => "https://api.deepseek.com/v1",
        "xai" => "https://api.x.ai/v1",
        "opencode" => "https://opencode.ai/zen/v1",
        "opencode-go" => "https://opencode.ai/zen/go/v1",
        _ => "https://api.openai.com/v1",
    }
}

pub async fn list(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<ProviderRow>>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let rows = sqlx::query_as::<_, ProviderRow>(
        "SELECT id, provider, label, base_url, default_model, is_default, created_at, updated_at
         FROM user_providers
         WHERE user_id = $1
         ORDER BY is_default DESC, created_at DESC",
    )
    .bind(user.id)
    .fetch_all(&state.db)
    .await
    .map_err(db_error)?;
    Ok(Json(rows))
}

pub async fn upsert(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<UpsertProviderBody>,
) -> Result<(StatusCode, Json<ProviderRow>), ApiError> {
    let user = session_user(&state, &headers).await?;
    let provider = body.provider.trim().to_ascii_lowercase();
    if !ALLOWED_PROVIDERS.contains(&provider.as_str()) || body.api_key.trim().is_empty() {
        return Err(ApiError::BAD_REQUEST);
    }
    let label = body
        .label
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("default");
    let (ciphertext, nonce) = state
        .vault
        .encrypt(user.id, body.api_key.trim().as_bytes())?;

    let is_default = body.is_default.unwrap_or(false);
    if is_default {
        sqlx::query("UPDATE user_providers SET is_default = false WHERE user_id = $1")
            .bind(user.id)
            .execute(&state.db)
            .await
            .map_err(db_error)?;
    }

    let row = sqlx::query_as::<_, ProviderRow>(
        "INSERT INTO user_providers (user_id, provider, label, key_ciphertext, key_nonce, base_url, default_model, is_default)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (user_id, provider, label)
         DO UPDATE SET
            key_ciphertext = EXCLUDED.key_ciphertext,
            key_nonce = EXCLUDED.key_nonce,
            base_url = EXCLUDED.base_url,
            default_model = EXCLUDED.default_model,
            is_default = EXCLUDED.is_default,
            updated_at = now()
         RETURNING id, provider, label, base_url, default_model, is_default, created_at, updated_at",
    )
    .bind(user.id)
    .bind(&provider)
    .bind(label)
    .bind(&ciphertext)
    .bind(&nonce)
    .bind(body.base_url.as_deref().map(str::trim).filter(|s| !s.is_empty()))
    .bind(body.default_model.as_deref().map(str::trim).filter(|s| !s.is_empty()))
    .bind(is_default)
    .fetch_one(&state.db)
    .await
    .map_err(db_error)?;

    Ok((StatusCode::CREATED, Json(row)))
}

pub async fn delete(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    let user = session_user(&state, &headers).await?;
    let res = sqlx::query("DELETE FROM user_providers WHERE id = $1 AND user_id = $2")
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

#[derive(sqlx::FromRow)]
struct EncryptedProvider {
    provider: String,
    key_ciphertext: Vec<u8>,
    key_nonce: Vec<u8>,
    base_url: Option<String>,
}

/// Decrypts the user's saved GitHub PAT (stored in `user_providers` with `provider = 'github'`), if any.
pub async fn resolve_github_token(state: &AppState, user_id: Uuid) -> Option<String> {
    let row = sqlx::query_as::<_, EncryptedProvider>(
        "SELECT provider, key_ciphertext, key_nonce, base_url
         FROM user_providers
         WHERE user_id = $1 AND provider = 'github'
         ORDER BY updated_at DESC
         LIMIT 1",
    )
    .bind(user_id)
    .fetch_optional(&state.db)
    .await
    .ok()??;
    let raw = state
        .vault
        .decrypt(user_id, &row.key_ciphertext, &row.key_nonce)
        .ok()?;
    String::from_utf8(raw).ok()
}

/// Resolves the upstream provider key for a user/provider pair (BYOK first, then platform credits).
pub async fn resolve_upstream(
    state: &AppState,
    user_id: Uuid,
    provider: &str,
) -> Result<ResolvedUpstream, ApiError> {
    if let Some(row) = sqlx::query_as::<_, EncryptedProvider>(
        "SELECT provider, key_ciphertext, key_nonce, base_url
         FROM user_providers
         WHERE user_id = $1 AND provider = $2
         ORDER BY is_default DESC, updated_at DESC
         LIMIT 1",
    )
    .bind(user_id)
    .bind(provider)
    .fetch_optional(&state.db)
    .await
    .map_err(db_error)?
    {
        let raw = state
            .vault
            .decrypt(user_id, &row.key_ciphertext, &row.key_nonce)?;
        let api_key = String::from_utf8(raw).map_err(|_| ApiError::SERVER)?;
        let base_url = row
            .base_url
            .unwrap_or_else(|| default_base_url(&row.provider).to_string());
        return Ok(ResolvedUpstream {
            provider: row.provider,
            base_url,
            api_key,
            is_byok: true,
        });
    }

    if let Some(platform_key) = state.platform_keys.get(provider) {
        let balance: i64 = sqlx::query_scalar(
            "SELECT COALESCE(SUM(amount_micros), 0)::bigint FROM credit_ledger WHERE user_id = $1",
        )
        .bind(user_id)
        .fetch_one(&state.db)
        .await
        .map_err(db_error)?;
        if balance <= 0 {
            return Err(ApiError(StatusCode::PAYMENT_REQUIRED, "insufficient_credits"));
        }
        return Ok(ResolvedUpstream {
            provider: provider.to_string(),
            base_url: default_base_url(provider).to_string(),
            api_key: platform_key.clone(),
            is_byok: false,
        });
    }

    Err(ApiError(
        StatusCode::BAD_REQUEST,
        "provider_key_not_configured",
    ))
}
