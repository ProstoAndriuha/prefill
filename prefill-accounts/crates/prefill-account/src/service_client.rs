use super::*;

pub struct Accounts {
    pub(super) base: String,
    pub(super) token: String,
    pub(super) app: String,
    pub(super) http: reqwest::Client,
    pub(super) cache: Mutex<HashMap<[u8; 32], (Instant, Session)>>,
}

impl Accounts {
    pub fn new(base: &str, token: &str, app: &str) -> Result<Self, String> {
        if token.len() < 32 {
            return Err("INTERNAL_TOKEN must be at least 32 characters, the same value the accounts service has".into());
        }
        if !(base.starts_with("http://") || base.starts_with("https://")) {
            return Err("ACCOUNTS_URL must start with http:// or https://".into());
        }
        if app.is_empty() || !app.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') {
            return Err("APP_ID must be lowercase letters, digits and -, e.g. journal".into());
        }
        let http = reqwest::Client::builder().timeout(Duration::from_secs(10)).build().map_err(|e| e.to_string())?;
        Ok(Self { base: base.trim_end_matches('/').to_owned(), token: token.to_owned(), app: app.to_owned(), http, cache: Mutex::new(HashMap::new()) })
    }

    pub fn from_env() -> Result<Self, String> {
        let get = |k: &str| std::env::var(k).unwrap_or_default();
        Self::new(&get("ACCOUNTS_URL"), &get("INTERNAL_TOKEN"), &get("APP_ID"))
    }

    pub fn app(&self) -> &str {
        &self.app
    }

    /// Fetch current entitlements for a user from a trusted background scheduler.
    pub async fn compute_plan(&self, user: uuid::Uuid) -> Result<Plan, Error> {
        let response = self.http.get(format!("{}/internal/plan/{user}", self.base))
            .bearer_auth(&self.token).send().await.map_err(|_| Error::Unavailable)?;
        if response.status() != StatusCode::OK {
            return Err(Error::Unavailable);
        }
        response.json().await.map_err(|_| Error::Unavailable)
    }

    /// Who sent this request, from the session cookie.
    pub async fn session(&self, headers: &HeaderMap) -> Result<Session, Error> {
        self.session_checked(headers, false).await
    }

    /// Fetch current entitlements directly for operations that authorize billable resources.
    pub async fn session_fresh(&self, headers: &HeaderMap) -> Result<Session, Error> {
        self.session_checked(headers, true).await
    }

    pub(super) async fn session_checked(&self, headers: &HeaderMap, fresh: bool) -> Result<Session, Error> {
        let token = cookie_token(headers).ok_or(Error::Unauthorized)?;
        let key: [u8; 32] = Sha256::digest(token.as_bytes()).into();
        if !fresh {
            if let Some((at, s)) = self.cache.lock().await.get(&key) {
                if at.elapsed() < CACHE_FOR {
                    return Ok(s.clone());
                }
            }
        }
        let res = self
            .http
            .get(format!("{}/internal/session", self.base))
            .bearer_auth(&self.token)
            .header("x-prefill-session", token)
            .send()
            .await
            .map_err(|e| {
                tracing::error!(error = %e, "accounts service unreachable");
                Error::Unavailable
            })?;
        match res.status() {
            StatusCode::OK => {}
            StatusCode::UNAUTHORIZED => {
                self.cache.lock().await.remove(&key);
                return Err(Error::Unauthorized);
            }
            status => {
                tracing::error!(%status, "accounts service refused a session check");
                return Err(Error::Unavailable);
            }
        }
        let session: Session = res.json().await.map_err(|_| Error::Unavailable)?;
        let mut cache = self.cache.lock().await;
        if cache.len() >= CACHE_MAX {
            cache.retain(|_, (at, _)| at.elapsed() < CACHE_FOR);
            if cache.len() >= CACHE_MAX {
                cache.clear();
            }
        }
        cache.insert(key, (Instant::now(), session.clone()));
        Ok(session)
    }

    /// Reserve `bytes` more for this app before storing them. Refused with
    /// [`Error::StorageFull`] when the person's plan can't hold them across every app. `op_id`
    /// is chosen by the caller once per change: retrying with the same id counts once, so it
    /// is always safe to retry after a timeout.
    pub async fn reserve(&self, user: Uuid, bytes: i64, op_id: Uuid) -> Result<Usage, Error> {
        self.change(user, bytes.max(0), op_id).await
    }

    /// Give back `bytes` after deleting or shrinking something, or after a write that failed
    /// once its bytes were reserved. Never refused for being over the limit.
    pub async fn release(&self, user: Uuid, bytes: i64) -> Result<Usage, Error> {
        if bytes <= 0 {
            return self.change(user, 0, Uuid::new_v4()).await;
        }
        self.change(user, -bytes, Uuid::new_v4()).await
    }

    pub(super) async fn change(&self, user: Uuid, delta: i64, op_id: Uuid) -> Result<Usage, Error> {
        let body = serde_json::json!({ "user_id": user, "app": self.app, "delta": delta, "op_id": op_id });
        // One retry with the same op id: a reply lost on the way back is counted once.
        for attempt in 0..2 {
            let res = self.http.post(format!("{}/internal/usage", self.base)).bearer_auth(&self.token).json(&body).send().await;
            let res = match res {
                Ok(r) => r,
                Err(e) if attempt == 0 => {
                    tracing::warn!(error = %e, "storage change failed; retrying once");
                    continue;
                }
                Err(e) => {
                    tracing::error!(error = %e, "accounts service unreachable for a storage change");
                    return Err(Error::Unavailable);
                }
            };
            return match res.status() {
                StatusCode::OK => res.json().await.map_err(|_| Error::Unavailable),
                StatusCode::PAYLOAD_TOO_LARGE => Err(Error::StorageFull),
                StatusCode::FORBIDDEN => {
                    // Either the person hasn't confirmed their address, or this product's token
                    // is wrong; only the first is the person's to fix.
                    let body: serde_json::Value = res.json().await.unwrap_or_default();
                    if body["error"] == "email_unverified" {
                        Err(Error::Unverified)
                    } else {
                        tracing::error!("accounts service refused this product's internal token");
                        Err(Error::Unavailable)
                    }
                }
                StatusCode::NOT_FOUND => Err(Error::Unauthorized),
                status => {
                    tracing::error!(%status, "accounts service refused a storage change");
                    Err(Error::Unavailable)
                }
            };
        }
        Err(Error::Unavailable)
    }

    /// Replace this app's share for each person with what it really stores, in bytes. Call it
    /// from a periodic job (hourly is plenty) with every person the app holds data for. Counts
    /// changed in the last few minutes are left alone, so a write in flight is never undone.
    /// Returns how many counts were wrong and fixed.
    pub async fn recount(&self, totals: &[(Uuid, i64)]) -> Result<u64, Error> {
        let mut fixed = 0;
        for chunk in totals.chunks(5_000) {
            let rows: Vec<_> = chunk.iter().map(|(u, b)| serde_json::json!({ "user_id": u, "bytes": b })).collect();
            let res = self
                .http
                .put(format!("{}/internal/usage", self.base))
                .bearer_auth(&self.token)
                .json(&serde_json::json!({ "app": self.app, "totals": rows }))
                .send()
                .await
                .map_err(|_| Error::Unavailable)?;
            if !res.status().is_success() {
                return Err(Error::Unavailable);
            }
            let out: serde_json::Value = res.json().await.map_err(|_| Error::Unavailable)?;
            fixed += out["fixed"].as_u64().unwrap_or(0);
        }
        Ok(fixed)
    }

    /// True when a request carries the shared internal token: use it to guard the product's
    /// `POST /internal/purge`.
    pub fn is_internal(&self, headers: &HeaderMap) -> bool {
        headers
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("Bearer "))
            .is_some_and(|t| ct_eq(t.as_bytes(), self.token.as_bytes()))
    }
}
