//! Public book discovery. All upstream access is mediated here, so a search or a book
//! already in the cache never makes a provider request. Private reading data is never cached here.
mod limits;
mod providers;
mod refresh;
mod shared;

use std::time::Duration;

use axum::{
    body::Bytes,
    extract::{Path, Query, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use serde::Deserialize;
use tokio::sync::Semaphore;

use crate::{auth, util::ApiError, AppState};
use providers::{ProviderError, Providers};

const MIB: usize = 1024 * 1024;
const MAX_FILE: usize = 32 * MIB;
const MAX_COVER: usize = 2 * MIB;
const MAX_SEARCH: usize = 1024 * 1024;

#[derive(Clone, Copy)]
enum Kind {
    Search,
    File,
    Cover,
}

impl Kind {
    fn limits(self) -> (Duration, Duration, usize) {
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

    fn mime(self, bytes: &[u8]) -> &'static str {
        match self {
            Self::Search => "application/json",
            Self::File => "application/epub+zip",
            Self::Cover if bytes.starts_with(&[0x89, b'P', b'N', b'G']) => "image/png",
            Self::Cover => "image/jpeg",
        }
    }

    fn valid(self, bytes: &[u8]) -> bool {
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
struct Fault {
    status: StatusCode,
    code: &'static str,
    retry: u64,
}

impl Fault {
    fn upstream() -> Self {
        Self {
            status: StatusCode::BAD_GATEWAY,
            code: "catalog_upstream",
            retry: 5,
        }
    }

    fn limited(seconds: u64) -> Self {
        Self {
            status: StatusCode::TOO_MANY_REQUESTS,
            code: "catalog_rate_limited",
            retry: seconds.clamp(1, 3600),
        }
    }

    fn unavailable() -> Self {
        Self {
            status: StatusCode::SERVICE_UNAVAILABLE,
            code: "catalog_busy",
            retry: 3,
        }
    }

    fn missing() -> Self {
        Self {
            status: StatusCode::NOT_FOUND,
            code: "catalog_unavailable",
            retry: 0,
        }
    }

    fn invalid() -> Self {
        Self {
            status: StatusCode::BAD_REQUEST,
            code: "invalid_catalog_request",
            retry: 0,
        }
    }

    fn from_provider(error: ProviderError) -> Self {
        match error {
            ProviderError::Invalid => Self::invalid(),
            ProviderError::RateLimited(wait) => Self::limited(wait.unwrap_or(60)),
            ProviderError::Unavailable => Self::missing(),
            ProviderError::Upstream => Self::upstream(),
        }
    }

    fn can_use_stale(self) -> bool {
        matches!(
            self.status,
            StatusCode::BAD_GATEWAY
                | StatusCode::SERVICE_UNAVAILABLE
                | StatusCode::TOO_MANY_REQUESTS
        )
    }

    fn api(self) -> ApiError {
        ApiError {
            status: self.status,
            code: self.code,
            retry_after_secs: (self.retry > 0).then_some(self.retry),
        }
    }
}

pub(crate) struct Gateway {
    client: reqwest::Client,
    providers: Providers,
    // Included in the hashed key so different provider configurations cannot
    // serve each other's cached results.
    cache_namespace: String,
    cover_queue: Semaphore,
    local_search_slots: Semaphore,
    standard_packages: Semaphore,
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

    fn cache_key(&self, source: &str, kind: Kind, key: &str) -> String {
        let version = if source == "gutenberg" && matches!(kind, Kind::Search) {
            self.providers.catalog_version()
        } else {
            String::new()
        };
        // The serialized key is hashed by shared::get before it reaches Postgres.
        serde_json::to_string(&("v1", &self.cache_namespace, version, key))
            .expect("strings serialize")
    }

    fn check_gutenberg(&self, source: &str, id: &str) -> Result<(), Fault> {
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

    async fn limit(&self, state: &AppState, headers: &HeaderMap) -> Result<(), ApiError> {
        let me = auth::me(state, headers).await?;
        limits::user(&state.db, &me.id.to_string())
            .await
            .map_err(Fault::api)
    }
}

fn reply(result: Result<(Bytes, &'static str), Fault>, kind: Kind) -> Result<Response, ApiError> {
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

#[derive(Deserialize)]
struct Search {
    #[serde(default)]
    source: String,
    #[serde(default)]
    q: String,
    #[serde(default = "first")]
    page: u32,
    #[serde(default)]
    language: String,
    #[serde(default = "popular")]
    sort: String,
    #[serde(default)]
    genre: String,
}

fn first() -> u32 {
    1
}
fn popular() -> String {
    "popular".to_owned()
}

fn valid_text(text: &str, max: usize) -> bool {
    text.chars().count() <= max && !text.chars().any(char::is_control)
}

impl Search {
    fn valid(&self) -> bool {
        (1..=1000).contains(&self.page)
            && matches!(
                self.source.as_str(),
                "gutenberg" | "openlibrary" | "standard"
            )
            && matches!(self.sort.as_str(), "popular" | "new")
            && valid_text(&self.q, 160)
            && valid_text(&self.genre, 64)
            && self.language.len() <= 12
            && self
                .language
                .bytes()
                .all(|c| c.is_ascii_alphabetic() || c == b'-')
    }
}

async fn search(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(mut query): Query<Search>,
) -> Result<Response, ApiError> {
    state.discovery.limit(&state, &headers).await?;
    query.source = query.source.trim().to_ascii_lowercase();
    query.q = query
        .q
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase();
    query.genre = query
        .genre
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase();
    query.language = query.language.trim().to_ascii_lowercase();
    query.sort = query.sort.trim().to_ascii_lowercase();
    if !query.valid() {
        return Err(Fault::invalid().api());
    }
    let key = serde_json::to_string(&(
        "search",
        &query.source,
        &query.q,
        query.page,
        &query.language,
        &query.sort,
        &query.genre,
    ))
    .map_err(|_| ApiError::SERVER)?;
    let key = state.discovery.cache_key(&query.source, Kind::Search, &key);
    let result = shared::get(&state.db, &key, Kind::Search, || async {
        let local = query.source == "gutenberg" && state.discovery.providers.local_gutenberg();
        let _local = if local {
            Some(
                state
                    .discovery
                    .local_search_slots
                    .try_acquire()
                    .map_err(|_| Fault::limited(1))?,
            )
        } else {
            None
        };
        if !local {
            limits::enter(&state.db, &query.source, "search").await?;
        }
        let result = state
            .discovery
            .providers
            .search(
                &state.discovery.client,
                &query.source,
                &query.q,
                query.page,
                &query.language,
                &query.sort,
                &query.genre,
            )
            .await
            .map_err(Fault::from_provider)
            .and_then(|page| serde_json::to_vec(&page).map_err(|_| Fault::upstream()));
        if !local {
            if let Err(fault) = result {
                limits::penalize(&state.db, &query.source, "search", fault).await;
            }
        }
        result
    })
    .await;
    reply(result, Kind::Search)
}

fn valid_id(source: &str, id: &str) -> bool {
    match source {
        "gutenberg" | "openlibrary" => {
            !id.is_empty()
                && id.len() <= 10
                && id.bytes().all(|c| c.is_ascii_digit())
                && id.parse::<u32>().is_ok_and(|n| n > 0)
        }
        "standard" => {
            !id.is_empty()
                && id.len() <= 180
                && id
                    .bytes()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-' || c == b'_')
                && id.contains('_')
        }
        _ => false,
    }
}

async fn get_file(
    state: AppState,
    headers: HeaderMap,
    source: String,
    id: String,
) -> Result<Response, ApiError> {
    state.discovery.limit(&state, &headers).await?;
    if !valid_id(&source, &id) || source == "openlibrary" {
        return Err(Fault::invalid().api());
    }
    let id = if source == "gutenberg" {
        id.parse::<u32>()
            .map_err(|_| Fault::invalid().api())?
            .to_string()
    } else {
        id
    };
    state
        .discovery
        .check_gutenberg(&source, &id)
        .map_err(Fault::api)?;
    let key = state
        .discovery
        .cache_key(&source, Kind::File, &format!("file:{source}:{id}"));
    let result = shared::get(&state.db, &key, Kind::File, || async {
        let _package = if source == "standard" {
            Some(
                state
                    .discovery
                    .standard_packages
                    .try_acquire()
                    .map_err(|_| Fault::limited(2))?,
            )
        } else {
            None
        };
        limits::enter(&state.db, &source, "file").await?;
        let result = state
            .discovery
            .providers
            .file(&state.discovery.client, &source, &id)
            .await
            .map_err(Fault::from_provider);
        if let Err(fault) = result {
            limits::penalize(&state.db, &source, "file", fault).await;
        }
        result
    })
    .await;
    // A catalog refresh may have removed the book while the cache was read.
    state
        .discovery
        .check_gutenberg(&source, &id)
        .map_err(Fault::api)?;
    reply(result, Kind::File)
}

async fn file(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((source, id)): Path<(String, String)>,
) -> Result<Response, ApiError> {
    get_file(state, headers, source, id).await
}

async fn gutenberg_file(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Response, ApiError> {
    get_file(state, headers, "gutenberg".to_owned(), id).await
}

async fn cover(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((source, id)): Path<(String, String)>,
) -> Result<Response, ApiError> {
    state.discovery.limit(&state, &headers).await?;
    if !valid_id(&source, &id) {
        return Err(Fault::invalid().api());
    }
    let id = if source == "standard" {
        id
    } else {
        id.parse::<u32>()
            .map_err(|_| Fault::invalid().api())?
            .to_string()
    };
    state
        .discovery
        .check_gutenberg(&source, &id)
        .map_err(Fault::api)?;
    let key = state
        .discovery
        .cache_key(&source, Kind::Cover, &format!("cover:{source}:{id}"));
    let result = shared::get(&state.db, &key, Kind::Cover, || async {
        let _queued = state
            .discovery
            .cover_queue
            .try_acquire()
            .map_err(|_| Fault::unavailable())?;
        limits::enter_cover(&state.db, &source).await?;
        let result = state
            .discovery
            .providers
            .cover(&state.discovery.client, &source, &id)
            .await
            .map_err(Fault::from_provider);
        if let Err(fault) = result {
            limits::penalize(&state.db, &source, "cover", fault).await;
        }
        result
    })
    .await;
    state
        .discovery
        .check_gutenberg(&source, &id)
        .map_err(Fault::api)?;
    reply(result, Kind::Cover)
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/books/search", get(search))
        .route("/api/books/file/{source}/{id}", get(file))
        .route("/api/books/file/{id}", get(gutenberg_file))
        .route("/api/books/cover/{source}/{id}", get(cover))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn retry_after_is_returned_to_clients() {
        let response = Fault::limited(42).api().into_response();
        assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(response.headers()[header::RETRY_AFTER], "42");
    }

    #[test]
    fn ids_and_queries_are_bounded() {
        assert!(valid_id("gutenberg", "1342"));
        assert!(valid_id("standard", "jane-austen_pride-and-prejudice"));
        for (source, id) in [
            ("gutenberg", "0"),
            ("gutenberg", "../1342"),
            ("standard", "../../etc"),
            ("standard", "a_b?x=1"),
            ("openlibrary", "OL123M"),
            ("unknown", "42"),
        ] {
            assert!(!valid_id(source, id), "{source}/{id}");
        }
        assert!(!valid_text("hello\nworld", 160));
        assert!(!valid_text(&"x".repeat(161), 160));
    }
}
