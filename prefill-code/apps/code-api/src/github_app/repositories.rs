use super::*;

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

pub(super) async fn get(state: &AppState, token: &str, path: &str) -> Result<Value, ApiError> {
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
    pub(super) fn permissions(self) -> Value {
        match self {
            Self::Clone => json!({"contents": "read"}),
            Self::Publish => json!({"contents": "write", "pull_requests": "write"}),
            Self::Review => json!({"contents": "read", "pull_requests": "read", "checks": "read"}),
        }
    }
}

#[test]
pub(super) fn checks_are_read_only_and_scoped_to_review() {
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
