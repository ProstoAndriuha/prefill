//! prefill Notes API: encrypted records and files, and the launch waitlist.
//! Zero-knowledge: it stores ciphertext only.
//!
//! Accounts, sign-in, plans, billing and the storage limit belong to the shared prefill account
//! service (sahil0x01/prefill-accounts), which every prefill app uses. Notes asks it who is
//! signed in and reserves storage there before it stores anything.

use prefill_service_config::Config;

mod auth;
mod blobs;
mod discovery;
mod members;
mod observe;
mod records;
mod s3;
mod shares;
mod util;
#[cfg(test)]
mod usage_tests;
mod waitlist;

use std::{net::SocketAddr, sync::Arc, time::Duration};

use axum::{
    extract::{FromRef, State},
    http::StatusCode,
    routing::{get, post, put},
    Router,
};
use sqlx::{
    postgres::{PgConnectOptions, PgPoolOptions},
    PgPool,
};
use tower_http::trace::TraceLayer;
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt, EnvFilter, Layer};
use util::RateLimiter;

/// The schema this service owns inside a shared Postgres. One schema per product.
const DEFAULT_SCHEMA: &str = "prefill_notes";
const TEN_MINUTES: Duration = Duration::from_secs(10 * 60);

pub struct Limits {
    pub waitlist: RateLimiter,
    pub writes: RateLimiter,
}

impl Limits {
    fn new() -> Self {
        Self {
            waitlist: RateLimiter::new(5, TEN_MINUTES),
            // Editing autosaves, so this is generous: 2 writes a second, sustained.
            writes: RateLimiter::new(1200, TEN_MINUTES),
        }
    }
}

#[derive(Clone)]
pub struct AppState {
    pub db: PgPool,
    pub limits: Arc<Limits>,
    pub trust_proxy: bool,
    pub(crate) discovery: Arc<discovery::Gateway>,
    /// The shared prefill account service: sessions, plans and storage.
    pub accounts: Arc<prefill_account::Accounts>,
    /// None until R2 (or another S3-compatible bucket) is configured.
    pub store: Option<Arc<s3::ObjectStore>>,
}

impl FromRef<AppState> for Arc<prefill_account::Accounts> {
    fn from_ref(state: &AppState) -> Self {
        state.accounts.clone()
    }
}

/// Schema names are interpolated into `CREATE SCHEMA`, so only allow plain identifiers.
fn valid_schema(name: &str) -> bool {
    let mut chars = name.chars();
    matches!(chars.next(), Some(c) if c.is_ascii_lowercase() || c == '_')
        && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
        && name.len() <= 63
        && !name.starts_with("pg_")
}

/// Create the schema if it is missing. Checks first, so a role that owns an
/// existing schema but cannot create schemas in the database still starts.
async fn ensure_schema(db: &PgPool, schema: &str) -> anyhow::Result<()> {
    let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = $1)")
        .bind(schema)
        .fetch_one(db)
        .await?;
    if !exists {
        // Safe: `schema` passed `valid_schema` (lowercase letters, digits, `_`).
        sqlx::query(sqlx::AssertSqlSafe(format!("CREATE SCHEMA \"{schema}\"")))
            .execute(db)
            .await?;
        tracing::info!(schema, "created schema");
    }
    Ok(())
}

/// Connect with every name resolved in `schema` only, creating it if needed, and run the
/// migrations there. The tests use it too, each with a schema of its own.
async fn connect(database_url: &str, schema: &str) -> anyhow::Result<PgPool> {
    anyhow::ensure!(valid_schema(schema), "DATABASE_SCHEMA must be a lowercase identifier, got {schema:?}");
    // Every connection resolves unqualified names in this schema only, so the
    // tables and sqlx's own `_sqlx_migrations` never land in `public` or in
    // another product's schema.
    let options = database_url.parse::<PgConnectOptions>()?.options([("search_path", schema)]);
    let db = PgPoolOptions::new()
        .max_connections(5)
        .acquire_timeout(Duration::from_secs(5))
        .connect_with(options)
        .await?;
    ensure_schema(&db, schema).await?;
    sqlx::migrate!("./migrations").run(&db).await?;
    Ok(db)
}

async fn health(State(state): State<AppState>) -> StatusCode {
    match sqlx::query("SELECT 1").execute(&state.db).await {
        Ok(_) => StatusCode::OK,
        Err(_) => StatusCode::SERVICE_UNAVAILABLE,
    }
}

fn router(state: AppState, books_enabled: bool) -> Router {
    let discovery = if books_enabled { discovery::routes() } else { Router::new() };
    Router::new()
        .route("/api/health", get(health))
        .route("/api/waitlist", post(waitlist::signup))
        .route("/api/records", get(records::list))
        .route(
            "/api/records/{id}",
            put(records::put).get(records::one)
                .delete(records::delete)
                .layer(axum::extract::DefaultBodyLimit::max(records::MAX_RECORD_BYTES * 4 / 3 + 4096)),
        )
        .merge(discovery)
        .route("/api/blobs", get(blobs::info).post(blobs::reserve))
        .route("/api/blobs/{id}", get(blobs::download).delete(blobs::remove))
        .route("/api/blobs/{id}/parts", post(blobs::parts))
        .route("/api/blobs/{id}/commit", post(blobs::commit))
        .route(
            "/api/shares",
            get(shares::list).post(shares::create)
                .layer(axum::extract::DefaultBodyLimit::max(shares::MAX_SHARE_BYTES * 4 / 3 + 4096)),
        )
        .route(
            "/api/shares/{id}",
            put(shares::update).delete(shares::delete)
                .layer(axum::extract::DefaultBodyLimit::max(shares::MAX_SHARE_BYTES * 4 / 3 + 4096)),
        )
        .route("/api/shares/item/{item_id}", get(shares::item_share))
        .route("/api/shares/{id}/grants/{user_id}", put(shares::add_grant).delete(shares::remove_grant))
        .route("/api/shared/{token}", get(shares::shared))
        .route("/internal/purge", post(members::purge))
        .route("/internal/cleanup-list", post(blobs::inventory))
        .route("/internal/cleanup-item", post(blobs::evict))
        // One line per request: status and time, inside the request's own span (id, route).
        .layer(
            TraceLayer::new_for_http()
                .make_span_with(|request: &axum::http::Request<axum::body::Body>| {
                    tracing::debug_span!("http", method = %request.method(), route = %observe::route_of(request.uri().path()))
                })
                .on_response(tower_http::trace::DefaultOnResponse::new().level(tracing::Level::INFO))
                // handlers log the cause themselves; this line is only context for it
                .on_failure(tower_http::trace::DefaultOnFailure::new().level(tracing::Level::WARN)),
        )
        .layer(axum::middleware::from_fn(observe::request))
        .with_state(state)
}

fn env_flag(config: &Config, name: &str, default: bool) -> bool {
    match config.var(name).as_deref() {
        Ok("1" | "true") => true,
        Ok("0" | "false") => false,
        _ => default,
    }
}

pub fn standalone() -> anyhow::Result<()> {
    dotenvy::dotenv().ok();
    // The reporter starts before the runtime so it also sees panics in worker threads.
    let reporter = observe::init(&Config::from_env(), "notes");
    let json_logs = std::env::var("LOG_FORMAT").is_ok_and(|v| v == "json");
    let filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("notes_api=info,tower_http=info"));
    let lines = if json_logs { tracing_subscriber::fmt::layer().json().boxed() } else { tracing_subscriber::fmt::layer().boxed() };
    // Errors become reports; warnings and info become the breadcrumbs shown with them.
    tracing_subscriber::registry().with(filter).with(lines).with(reporter.is_some().then(|| sentry::integrations::tracing::ErrorLayer::new().with_filter(tracing_subscriber::filter::LevelFilter::ERROR)))
        .with(reporter.is_some().then(sentry::integrations::tracing::BreadcrumbLayer::new)).init();
    if reporter.is_some() {
        tracing::info!("error reporting is on");
    }
    tokio::runtime::Builder::new_multi_thread().enable_all().build()?.block_on(run(Config::from_env()))
}

pub fn reporter(config: &Config, service: &str) -> Option<sentry::ClientInitGuard> {
    observe::init(config, service)
}

pub async fn run(config: Config) -> anyhow::Result<()> {
    run_with_ready(config, None).await
}

pub async fn run_with_ready(
    config: Config,
    ready: Option<std::sync::Arc<tokio::sync::Barrier>>,
) -> anyhow::Result<()> {
    let bind: SocketAddr = config.var("BIND_ADDR")
        .unwrap_or_else(|_| "127.0.0.1:8080".into()).parse()?;
    let listener = tokio::net::TcpListener::bind(bind).await?;
    let app = prepare(config, ready).await?;
    tracing::info!(%bind, "service listening");
    axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>())
        .with_graceful_shutdown(async { let _ = tokio::signal::ctrl_c().await; })
        .await?;
    Ok(())
}

/// Initialize this service's database, routes and background jobs.
pub async fn prepare(
    config: Config,
    ready: Option<std::sync::Arc<tokio::sync::Barrier>>,
) -> anyhow::Result<Router> {
    let database_url = config.var("DATABASE_URL")
        .ok()
        .filter(|v| !v.is_empty())
        .ok_or_else(|| anyhow::anyhow!("DATABASE_URL is not set; point it at the shared Postgres"))?;
    let trust_proxy = env_flag(&config, "TRUST_PROXY", false);
    let books_enabled = config.get("APP_ID") == "drive";
    // ACCOUNTS_URL, INTERNAL_TOKEN and APP_ID (defaults to `notes`).
    let accounts = prefill_account::Accounts::new(&config.get("ACCOUNTS_URL"), &config.get("INTERNAL_TOKEN"), &config.var("APP_ID").ok().filter(|v| !v.is_empty()).unwrap_or_else(|| "notes".into())).map_err(|e| anyhow::anyhow!(e))?;

    let schema = config.var("DATABASE_SCHEMA").unwrap_or_else(|_| DEFAULT_SCHEMA.into());
    anyhow::ensure!(valid_schema(&schema), "DATABASE_SCHEMA must be a lowercase identifier, got {schema:?}");

    let db = connect(&database_url, &schema).await?;
    tracing::info!(schema, "migrations applied");

    let state = AppState {
        db,
        limits: Arc::new(Limits::new()),
        trust_proxy,
        discovery: Arc::new(discovery::Gateway::new(&config)?),
        accounts: Arc::new(accounts),
        store: s3::ObjectStore::from_config(&config)?.map(Arc::new),
    };
    if books_enabled {
        state.discovery.start_refresh(state.db.clone(), &config);
    }
    if let Some(barrier) = ready {
        barrier.wait().await;
    }
    if let Some(store) = state.store.clone() {
        let state = state.clone();
        prefill_service_config::spawn(async move {
            let mut tick = tokio::time::interval(Duration::from_secs(10 * 60));
            loop {
                tick.tick().await;
                match blobs::reap_pending(&state, &store).await {
                    Ok(0) => {}
                    Ok(n) => tracing::info!(removed = n, "removed unfinished uploads"),
                    Err(e) => tracing::error!(error = %e, "unfinished upload cleanup failed"),
                }
            }
        });
    }
    {
        // Tell the account service what Notes really stores, which fixes any drift in the
        // shared storage count.
        let state = state.clone();
        prefill_service_config::spawn(async move {
            let mut tick = tokio::time::interval(Duration::from_secs(60 * 60));
            loop {
                tick.tick().await;
                match members::recount(&state).await {
                    Ok(0) => {}
                    Ok(n) => tracing::warn!(fixed = n, "storage counts drifted and were fixed"),
                    Err(e) => tracing::error!(error = %e, "storage recount failed"),
                }
            }
        });
    }
    Ok(router(state, books_enabled).layer(axum::Extension(sentry::Hub::current())))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn schema_names() {
        for ok in ["prefill_notes", "notes", "_x1"] {
            assert!(valid_schema(ok), "{ok}");
        }
        for bad in ["", "Notes", "1notes", "pg_temp", "a-b", "a\"; DROP", "public.x"] {
            assert!(!valid_schema(bad), "{bad}");
        }
    }
}
