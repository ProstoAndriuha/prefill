use super::*;

#[derive(Clone)]
pub struct Config {
    pub(super) client_id: String,
    pub(super) client_secret: String,
    pub(super) slug: String,
    pub(super) app_id: String,
    pub(super) private_key: Arc<RsaKeyPair>,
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

    pub(super) fn install_url(&self) -> String {
        format!("https://github.com/apps/{}/installations/new", self.slug)
    }
}

pub(super) fn hash(value: &str) -> Vec<u8> {
    digest::digest(&digest::SHA256, value.as_bytes())
        .as_ref()
        .to_vec()
}

pub(super) fn upstream() -> ApiError {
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
