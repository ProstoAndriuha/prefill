use super::*;

pub(super) const MIB: usize = 1024 * 1024;

pub(super) const MAX_FILE: usize = 32 * MIB;

pub(super) const MAX_COVER: usize = 2 * MIB;

pub(super) const MAX_SEARCH: usize = 1024 * 1024;

#[derive(Clone, Copy)]
pub(super) enum Kind {
    Search,
    File,
    Cover,
}

impl Kind {
    pub(super) fn limits(self) -> (Duration, Duration, usize) {
        match self {
            Self::Search => (
                Duration::from_secs(15 * 60),
                Duration::from_secs(24 * 3600),
                MAX_SEARCH,
            ),
            Self::File => (
                Duration::from_secs(24 * 3600),
                Duration::from_secs(7 * 24 * 3600),
                MAX_FILE,
            ),
            Self::Cover => (
                Duration::from_secs(24 * 3600),
                Duration::from_secs(7 * 24 * 3600),
                MAX_COVER,
            ),
        }
    }

    pub(super) fn mime(self, bytes: &[u8]) -> &'static str {
        match self {
            Self::Search => "application/json",
            Self::File => "application/epub+zip",
            Self::Cover if bytes.starts_with(&[0x89, b'P', b'N', b'G']) => "image/png",
            Self::Cover => "image/jpeg",
        }
    }

    pub(super) fn valid(self, bytes: &[u8]) -> bool {
        let (_, _, max) = self.limits();
        if bytes.is_empty() || bytes.len() > max {
            return false;
        }
        match self {
            Self::Search => true,
            Self::File => bytes.starts_with(b"PK\x03\x04"),
            Self::Cover => {
                bytes.starts_with(&[0xff, 0xd8, 0xff])
                    || bytes.starts_with(&[0x89, b'P', b'N', b'G', 13, 10, 26, 10])
            }
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub(super) struct Fault {
    pub(super) status: StatusCode,
    pub(super) code: &'static str,
    pub(super) retry: u64,
}

impl Fault {
    pub(super) fn upstream() -> Self {
        Self {
            status: StatusCode::BAD_GATEWAY,
            code: "catalog_upstream",
            retry: 5,
        }
    }

    pub(super) fn limited(seconds: u64) -> Self {
        Self {
            status: StatusCode::TOO_MANY_REQUESTS,
            code: "catalog_rate_limited",
            retry: seconds.clamp(1, 3600),
        }
    }

    pub(super) fn unavailable() -> Self {
        Self {
            status: StatusCode::SERVICE_UNAVAILABLE,
            code: "catalog_busy",
            retry: 3,
        }
    }

    pub(super) fn missing() -> Self {
        Self {
            status: StatusCode::NOT_FOUND,
            code: "catalog_unavailable",
            retry: 0,
        }
    }

    pub(super) fn invalid() -> Self {
        Self {
            status: StatusCode::BAD_REQUEST,
            code: "invalid_catalog_request",
            retry: 0,
        }
    }

    pub(super) fn from_provider(error: ProviderError) -> Self {
        match error {
            ProviderError::Invalid => Self::invalid(),
            ProviderError::RateLimited(wait) => Self::limited(wait.unwrap_or(60)),
            ProviderError::Unavailable => Self::missing(),
            ProviderError::Upstream => Self::upstream(),
        }
    }

    pub(super) fn can_use_stale(self) -> bool {
        matches!(
            self.status,
            StatusCode::BAD_GATEWAY
                | StatusCode::SERVICE_UNAVAILABLE
                | StatusCode::TOO_MANY_REQUESTS
        )
    }

    pub(super) fn api(self) -> ApiError {
        ApiError {
            status: self.status,
            code: self.code,
            retry_after_secs: (self.retry > 0).then_some(self.retry),
        }
    }
}

pub(crate) struct Gateway {
    pub(super) client: reqwest::Client,
    pub(super) providers: Providers,
    // Included in the hashed key so different provider configurations cannot
    // serve each other's cached results.
    pub(super) cache_namespace: String,
    pub(super) cover_queue: Semaphore,
    pub(super) local_search_slots: Semaphore,
    pub(super) standard_packages: Semaphore,
}

impl Gateway {
    pub(crate) fn new(config: &prefill_service_config::Config) -> anyhow::Result<Self> {
        let client = reqwest::Client::builder()
            .user_agent("PrefillBooks/1.0 (+https://prefill.here/books/)")
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(25))
            .redirect(reqwest::redirect::Policy::none())
            .build()?;
        let gutendex = config
            .var("GUTENDEX_BASE_URL")
            .ok()
            .filter(|v| !v.trim().is_empty());
        let providers = Providers::new(gutendex.as_deref())
            .map_err(|e| anyhow::anyhow!("invalid book provider configuration: {e}"))?;
        Ok(Self {
            client,
            providers,
            cache_namespace: gutendex.unwrap_or_default(),
            cover_queue: Semaphore::new(32),
            local_search_slots: Semaphore::new(4),
            standard_packages: Semaphore::new(1),
        })
    }

    pub(super) fn cache_key(&self, source: &str, kind: Kind, key: &str) -> String {
        let version = if source == "gutenberg" && matches!(kind, Kind::Search) {
            self.providers.catalog_version()
        } else {
            String::new()
        };
        // The serialized key is hashed by shared::get before it reaches Postgres.
        serde_json::to_string(&("v1", &self.cache_namespace, version, key))
            .expect("strings serialize")
    }

    pub(super) fn check_gutenberg(&self, source: &str, id: &str) -> Result<(), Fault> {
        if source == "gutenberg" && self.providers.local_gutenberg() {
            let id = id.parse::<u32>().map_err(|_| Fault::invalid())?;
            if !self.providers.contains_gutenberg(id) {
                return Err(Fault::missing());
            }
        }
        Ok(())
    }

    pub(crate) fn start_refresh(
        &self,
        pool: sqlx::PgPool,
        config: &prefill_service_config::Config,
    ) {
        let enabled = !matches!(
            config.var("PREFILL_GUTENBERG_REFRESH_ENABLED").as_deref(),
            Ok("0" | "false" | "off")
        );
        refresh::start(pool, self.providers.clone(), enabled);
    }

    pub(super) async fn limit(&self, state: &AppState, headers: &HeaderMap) -> Result<(), ApiError> {
        let me = auth::me(state, headers).await?;
        limits::user(&state.db, &me.id.to_string())
            .await
            .map_err(Fault::api)
    }
}

pub(super) fn reply(result: Result<(Bytes, &'static str), Fault>, kind: Kind) -> Result<Response, ApiError> {
    let (bytes, cache) = result.map_err(Fault::api)?;
    let mut res = bytes.clone().into_response();
    res.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static(kind.mime(&bytes)),
    );
    res.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-store"),
    );
    res.headers_mut()
        .insert("x-prefill-catalog-cache", HeaderValue::from_static(cache));
    res.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    if matches!(kind, Kind::Cover) {
        // Keep cover responses non-executable even when opened directly.
        res.headers_mut().insert(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static(
                "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox",
            ),
        );
    }
    Ok(res)
}
