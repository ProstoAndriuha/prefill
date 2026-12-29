//! GitHub App user authorization. GitHub filters installation repositories to the
//! intersection of the user's access and the app's installation permissions.
use crate::{
    accounts::{db_error, session_user},
    util::ApiError,
    AppState,
};
use axum::{
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
    response::Redirect,
    Json,
};
use base64::{
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
    Engine,
};
use chrono::{DateTime, Utc};
use ring::{
    digest,
    rand::SystemRandom,
    signature::{RsaKeyPair, RSA_PKCS1_SHA256},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Arc;
use uuid::Uuid;

#[derive(Clone)]
pub struct Config {
    client_id: String,
    client_secret: String,
    slug: String,
    app_id: String,
    private_key: Arc<RsaKeyPair>,
}

impl Config {
    pub fn from_config(config: &prefill_service_config::Config) -> Option<Self> {
        let get = |name| config.var(name).ok().filter(|s| !s.trim().is_empty());
        let slug = get("GITHUB_APP_SLUG")?;
        if !slug.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
            return None;
        }
        let pem = get("GITHUB_APP_PRIVATE_KEY")?.replace("\\n", "\n");
        let der = STANDARD
            .decode(
                pem.lines()
                    .filter(|line| !line.starts_with("-----"))
                    .collect::<String>(),
            )
            .ok()?;
        let key = RsaKeyPair::from_pkcs8(&der)
            .or_else(|_| RsaKeyPair::from_der(&der))
            .ok()?;
        Some(Self {
            client_id: get("GITHUB_APP_CLIENT_ID")?,
            client_secret: get("GITHUB_APP_CLIENT_SECRET")?,
            slug,
            app_id: get("GITHUB_APP_ID")?,
            private_key: Arc::new(key),
        })
    }

    fn install_url(&self) -> String {
        format!("https://github.com/apps/{}/installations/new", self.slug)
    }
}

fn hash(value: &str) -> Vec<u8> {
    digest::digest(&digest::SHA256, value.as_bytes())
        .as_ref()
        .to_vec()
}

fn upstream() -> ApiError {
    ApiError(StatusCode::BAD_GATEWAY, "github_unavailable")
}

pub async fn status(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let connected: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM github_user_tokens WHERE user_id=$1)")
            .bind(user.id)
            .fetch_one(&state.db)
            .await
            .map_err(db_error)?;
    Ok(Json(
        json!({"configured": state.github_app.is_some(), "connected": connected,
        "install_url": state.github_app.as_ref().map(Config::install_url)}),
    ))
}

pub async fn connect(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Redirect, ApiError> {
    let user = session_user(&state, &headers).await?;
    let app = state.github_app.as_ref().ok_or(ApiError(
        StatusCode::SERVICE_UNAVAILABLE,
        "github_app_unconfigured",
    ))?;
    let nonce = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    sqlx::query("DELETE FROM github_oauth_states WHERE expires_at < now()")
        .execute(&state.db)
        .await
        .map_err(db_error)?;
    sqlx::query("INSERT INTO github_oauth_states(state_hash,user_id,expires_at) VALUES($1,$2,now()+interval '10 minutes')")
        .bind(hash(&nonce)).bind(user.id).execute(&state.db).await.map_err(db_error)?;
    let mut url = reqwest::Url::parse("https://github.com/login/oauth/authorize")
        .map_err(|_| ApiError::SERVER)?;
    url.query_pairs_mut()
        .append_pair("client_id", &app.client_id)
        .append_pair(
            "redirect_uri",
            &format!(
                "{}/api/github/callback",
                state.public_origin.trim_end_matches('/')
            ),
        )
        .append_pair("state", &nonce);
    Ok(Redirect::to(url.as_str()))
}

#[derive(Deserialize)]
pub struct Callback {
    code: Option<String>,
    state: Option<String>,
}

#[derive(Deserialize, Serialize)]
struct Tokens {
    access_token: String,
    refresh_token: Option<String>,
    expires_in: Option<i64>,
}

async fn exchange(state: &AppState, fields: Value) -> Result<Tokens, ApiError> {
    let app = state.github_app.as_ref().ok_or(ApiError::SERVER)?;
    let mut body = fields;
    body["client_id"] = json!(app.client_id);
    body["client_secret"] = json!(app.client_secret);
    let response = state
        .http
        .post("https://github.com/login/oauth/access_token")
        .timeout(std::time::Duration::from_secs(15))
        .header("Accept", "application/json")
        .json(&body)
        .send()
        .await
        .map_err(|_| upstream())?
        .error_for_status()
        .map_err(|_| upstream())?;
    let token: Tokens = response.json().await.map_err(|_| upstream())?;
    if token.access_token.is_empty() {
        return Err(upstream());
    }
    Ok(token)
}

async fn store(
    state: &AppState,
    user: Uuid,
    token: &Tokens,
    conn: &mut sqlx::PgConnection,
) -> Result<(), ApiError> {
    let bytes = serde_json::to_vec(token).map_err(|_| ApiError::SERVER)?;
    let (ct, nonce) = state.vault.encrypt(user, &bytes)?;
    let expires = token
        .expires_in
        .filter(|s| *s > 0 && *s < 31_536_000)
        .map(|s| Utc::now() + chrono::Duration::seconds(s));
    sqlx::query(
        "INSERT INTO github_user_tokens(user_id,ciphertext,nonce,expires_at) VALUES($1,$2,$3,$4)
        ON CONFLICT(user_id) DO UPDATE SET ciphertext=EXCLUDED.ciphertext,nonce=EXCLUDED.nonce,
        expires_at=EXCLUDED.expires_at,updated_at=now()",
    )
    .bind(user)
    .bind(ct)
    .bind(nonce)
    .bind(expires)
    .execute(conn)
    .await
    .map_err(db_error)?;
    Ok(())
}

pub async fn callback(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<Callback>,
) -> Result<Redirect, ApiError> {
    let signed_in = session_user(&state, &headers).await?;
    let code = q
        .code
        .filter(|s| !s.is_empty())
        .ok_or(ApiError::BAD_REQUEST)?;
    let nonce = q
        .state
        .filter(|s| s.len() == 64)
        .ok_or(ApiError::BAD_REQUEST)?;
    // Consume the state before exchanging the code, preventing replay.
    let user: Option<Uuid> = sqlx::query_scalar("DELETE FROM github_oauth_states WHERE state_hash=$1 AND user_id=$2 AND expires_at>now() RETURNING user_id")
        .bind(hash(&nonce)).bind(signed_in.id).fetch_optional(&state.db).await.map_err(db_error)?;
    let user = user.ok_or(ApiError::BAD_REQUEST)?;
    let token = exchange(&state, json!({"code":code})).await?;
    let mut conn = state.db.acquire().await.map_err(db_error)?;
    store(&state, user, &token, &mut conn).await?;
    drop(conn);
    if accessible(&state, user)
        .await?
        .is_some_and(|repos| repos.is_empty())
    {
        return Ok(Redirect::to(
            &state
                .github_app
                .as_ref()
                .ok_or(ApiError::SERVER)?
                .install_url(),
        ));
    }
    Ok(Redirect::to(&format!(
        "{}/",
        state.public_origin.trim_end_matches('/')
    )))
}

/// Refresh under a row lock so concurrent requests cannot reuse a rotating refresh token.
pub async fn token(state: &AppState, user: Uuid) -> Result<Option<String>, ApiError> {
    if state.github_app.is_none() {
        return Ok(None);
    }
    let mut tx = state.db.begin().await.map_err(db_error)?;
    let row: Option<(Vec<u8>, Vec<u8>, Option<DateTime<Utc>>)> = sqlx::query_as(
        "SELECT ciphertext,nonce,expires_at FROM github_user_tokens WHERE user_id=$1 FOR UPDATE",
    )
    .bind(user)
    .fetch_optional(&mut *tx)
    .await
    .map_err(db_error)?;
    let Some((ct, nonce, expires)) = row else {
        return Ok(None);
    };
    let bytes = state.vault.decrypt(user, &ct, &nonce)?;
    let mut token: Tokens = serde_json::from_slice(&bytes).map_err(|_| ApiError::SERVER)?;
    if expires.is_some_and(|t| t <= Utc::now() + chrono::Duration::seconds(60)) {
        let refresh = token.refresh_token.as_ref().ok_or(ApiError(
            StatusCode::UNAUTHORIZED,
            "github_reconnect_required",
        ))?;
        token = exchange(
            state,
            json!({"grant_type":"refresh_token","refresh_token":refresh}),
        )
        .await?;
        store(state, user, &token, &mut tx).await?;
    }
    tx.commit().await.map_err(db_error)?;
    Ok(Some(token.access_token))
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Repository {
    pub github_repo_id: i64,
    pub full_name: String,
    pub default_branch: String,
    pub private: bool,
    pub installation_id: i64,
    #[serde(default)]
    pub can_push: bool,
}

async fn get(state: &AppState, token: &str, path: &str) -> Result<Value, ApiError> {
    state
        .http
        .get(format!("https://api.github.com{path}"))
        .timeout(std::time::Duration::from_secs(15))
        .header("User-Agent", "prefill-code")
        .header("Accept", "application/vnd.github+json")
        .bearer_auth(token)
        .send()
        .await
        .map_err(|_| upstream())?
        .error_for_status()
        .map_err(|_| upstream())?
        .json()
        .await
        .map_err(|_| upstream())
}

pub async fn accessible(state: &AppState, user: Uuid) -> Result<Option<Vec<Repository>>, ApiError> {
    let Some(token) = token(state, user).await? else {
        return Ok(None);
    };
    let mut result = Vec::new();
    for page in 1..=100 {
        let v = get(
            state,
            &token,
            &format!("/user/installations?per_page=100&page={page}"),
        )
        .await?;
        let installs = v["installations"].as_array().ok_or_else(upstream)?;
        for install in installs {
            let id = install["id"].as_i64().ok_or_else(upstream)?;
            for rp in 1..=100 {
                let v = get(
                    state,
                    &token,
                    &format!("/user/installations/{id}/repositories?per_page=100&page={rp}"),
                )
                .await?;
                let repos = v["repositories"].as_array().ok_or_else(upstream)?;
                for repo in repos {
                    result.push(Repository {
                        github_repo_id: repo["id"].as_i64().ok_or_else(upstream)?,
                        full_name: repo["full_name"].as_str().ok_or_else(upstream)?.to_owned(),
                        default_branch: repo["default_branch"]
                            .as_str()
                            .ok_or_else(upstream)?
                            .to_owned(),
                        private: repo["private"].as_bool().ok_or_else(upstream)?,
                        installation_id: id,
                        can_push: repo["permissions"]["push"].as_bool().unwrap_or(false),
                    });
                }
                if repos.len() < 100 {
                    break;
                }
            }
        }
        if installs.len() < 100 {
            break;
        }
    }
    result.sort_by(|a, b| a.full_name.cmp(&b.full_name));
    result.dedup_by_key(|r| r.github_repo_id);
    Ok(Some(result))
}

pub async fn repositories(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<Repository>>, ApiError> {
    let user = session_user(&state, &headers).await?;
    Ok(Json(accessible(&state, user.id).await?.unwrap_or_default()))
}

pub async fn disconnect(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<StatusCode, ApiError> {
    let user = session_user(&state, &headers).await?;
    sqlx::query("DELETE FROM github_user_tokens WHERE user_id=$1")
        .bind(user.id)
        .execute(&state.db)
        .await
        .map_err(db_error)?;
    sqlx::query("DELETE FROM github_oauth_states WHERE user_id=$1")
        .bind(user.id)
        .execute(&state.db)
        .await
        .map_err(db_error)?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum RepoAccess {
    Clone,
    Publish,
    Review,
}

impl RepoAccess {
    fn permissions(self) -> Value {
        match self {
            Self::Clone => json!({"contents": "read"}),
            Self::Publish => json!({"contents": "write", "pull_requests": "write"}),
            Self::Review => json!({"contents": "read", "pull_requests": "read", "checks": "read"}),
        }
    }
}

#[test]
fn checks_are_read_only_and_scoped_to_review() {
    assert_eq!(
        RepoAccess::Review.permissions(),
        json!({
            "contents": "read", "pull_requests": "read", "checks": "read"
        })
    );
    for access in [RepoAccess::Clone, RepoAccess::Publish] {
        assert!(access.permissions().get("checks").is_none());
    }
}

/// Resolve credentials only for a repository currently accessible to this user.
/// Legacy personal tokens remain available for users who have not connected the app.
pub async fn token_for_repo(
    state: &AppState,
    user: Uuid,
    name: &str,
    access: RepoAccess,
) -> Result<Option<String>, ApiError> {
    if !crate::github::valid_repo_name(name) {
        return Err(ApiError::BAD_REQUEST);
    }
    if let Some(repos) = accessible(state, user).await? {
        let repo = repos
            .iter()
            .find(|r| r.full_name.eq_ignore_ascii_case(name))
            .ok_or(ApiError(
                StatusCode::FORBIDDEN,
                "github_repository_inaccessible",
            ))?;
        if access == RepoAccess::Publish && !repo.can_push {
            return Err(ApiError(
                StatusCode::FORBIDDEN,
                "github_repository_read_only",
            ));
        }
        let app = state.github_app.as_ref().ok_or(ApiError::SERVER)?;
        let now = Utc::now().timestamp();
        let header = URL_SAFE_NO_PAD.encode(br#"{"alg":"RS256","typ":"JWT"}"#);
        let claims = URL_SAFE_NO_PAD.encode(
            serde_json::to_vec(&json!({"iat":now-60,"exp":now+540,"iss":app.app_id}))
                .map_err(|_| ApiError::SERVER)?,
        );
        let message = format!("{header}.{claims}");
        let mut signature = vec![0; app.private_key.public().modulus_len()];
        app.private_key
            .sign(
                &RSA_PKCS1_SHA256,
                &SystemRandom::new(),
                message.as_bytes(),
                &mut signature,
            )
            .map_err(|_| ApiError::SERVER)?;
        let jwt = format!("{message}.{}", URL_SAFE_NO_PAD.encode(signature));
        // Limit the credential sent to the sandbox to this repository only.
        let response = state
            .http
            .post(format!(
                "https://api.github.com/app/installations/{}/access_tokens",
                repo.installation_id
            ))
            .timeout(std::time::Duration::from_secs(15))
            .header("User-Agent", "prefill-code")
            .header("Accept", "application/vnd.github+json")
            .bearer_auth(jwt)
            .json(&json!({"repository_ids":[repo.github_repo_id],
                "permissions":access.permissions()}))
            .send()
            .await
            .map_err(|_| upstream())?
            .error_for_status()
            .map_err(|_| upstream())?;
        let data: Value = response.json().await.map_err(|_| upstream())?;
        return Ok(Some(
            data["token"]
                .as_str()
                .filter(|s| !s.is_empty())
                .ok_or_else(upstream)?
                .to_owned(),
        ));
    }
    Ok(crate::providers::resolve_github_token(state, user).await)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn state_hash_is_deterministic_and_does_not_store_the_nonce() {
        let nonce = "0123456789abcdef";
        let digest = hash(nonce);
        assert_eq!(digest.len(), 32);
        assert_eq!(digest, hash(nonce));
        assert_ne!(digest, hash("different"));
    }

    #[test]
    fn incomplete_or_invalid_configuration_is_disabled() {
        let mut config = prefill_service_config::Config::from_env();
        config.set("GITHUB_APP_SLUG", "../invalid".into());
        assert!(Config::from_config(&config).is_none());
        config.set("GITHUB_APP_SLUG", "valid-app".into());
        config.set("GITHUB_APP_PRIVATE_KEY", "invalid".into());
        assert!(Config::from_config(&config).is_none());
    }
}
