//! Prefill Code API: async cloud coding agent threads powered by `ruy v2`,
//! Agent37 sandboxes, local runners, and Prefill's shared accounts/Postgres/R2 stack.

use std::{collections::HashMap, net::SocketAddr, sync::Arc, time::Duration};

use axum::{
    extract::State,
    http::StatusCode,
    routing::{any, delete, get, patch, post},
    Router,
};
use prefill_service_config::Config;
use sqlx::{
    postgres::{PgConnectOptions, PgPoolOptions},
    PgPool,
};
use tower_http::trace::TraceLayer;
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt, EnvFilter, Layer};

mod accounts;
mod github;
mod github_app;
mod hub;
mod llm_proxy;
mod model_catalog;
mod portals;
mod providers;
mod runners;
mod sandbox;
mod threads;
mod usage;
mod util;
mod vault;

const DEFAULT_SCHEMA: &str = "prefill_code";

#[derive(Clone)]
pub struct AppState {
    pub db: PgPool,
    pub accounts: Arc<accounts::Accounts>,
    pub vault: vault::VaultKey,
    pub tokens: vault::RunnerTokens,
    pub http: reqwest::Client,
    pub platform_keys: Arc<HashMap<String, String>>,
    pub hub: hub::ThreadHub,
    pub sandbox: Option<Arc<dyn sandbox::SandboxProvider>>,
    pub default_sandbox_template: String,
    pub public_origin: String,
    pub github_app: Option<github_app::Config>,
    pub ruy_bin_path: String,
}

fn valid_schema(name: &str) -> bool {
    let mut chars = name.chars();
    matches!(chars.next(), Some(c) if c.is_ascii_lowercase() || c == '_')
        && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
        && name.len() <= 63
        && !name.starts_with("pg_")
}

async fn ensure_schema(db: &PgPool, schema: &str) -> anyhow::Result<()> {
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = $1)")
            .bind(schema)
            .fetch_one(db)
            .await?;
    if !exists {
        sqlx::query(sqlx::AssertSqlSafe(format!("CREATE SCHEMA \"{schema}\"")))
            .execute(db)
            .await?;
        tracing::info!(schema, "created schema");
    }
    Ok(())
}

pub async fn connect(database_url: &str, schema: &str) -> anyhow::Result<PgPool> {
    anyhow::ensure!(
        valid_schema(schema),
        "DATABASE_SCHEMA must be a lowercase identifier, got {schema:?}"
    );
    let options = database_url
        .parse::<PgConnectOptions>()?
        .options([("search_path", schema)]);
    let db = PgPoolOptions::new()
        .max_connections(5)
        .acquire_timeout(Duration::from_secs(5))
        .connect_with(options)
        .await?;
    ensure_schema(&db, schema).await?;
    sqlx::migrate!("./migrations").run(&db).await?;
    prefill_compute::initialize(&db).await?;
    // Register retained environments created before compute metering was introduced.
    sqlx::query("INSERT INTO prefill_compute.disks(app,resource_id,user_id,retention_hours,weight,expires_at)
        SELECT 'code',id,user_id,24,compute_requested_weight,updated_at+interval '24 hours'
        FROM threads WHERE runner_mode='agent37' AND sandbox_state='sleeping' AND sandbox_id IS NOT NULL
        ON CONFLICT(app,resource_id) DO NOTHING").execute(&db).await?;
    Ok(db)
}

async fn health(State(state): State<AppState>) -> StatusCode {
    match sqlx::query("SELECT 1").execute(&state.db).await {
        Ok(_) => StatusCode::OK,
        Err(_) => StatusCode::SERVICE_UNAVAILABLE,
    }
}

fn router(state: AppState) -> Router {
    Router::new()
        .route("/api/health", get(health))
        .route("/api/catalog/models", get(model_catalog::models))
        .route("/api/threads", get(threads::list).post(threads::create))
        .route(
            "/api/threads/{id}",
            get(threads::one).delete(threads::delete),
        )
        .route("/api/threads/{id}/cleanup", patch(threads::set_cleanup))
        .route("/api/threads/{id}/diff", get(hub::thread_diff))
        .route("/api/threads/{id}/ready", get(hub::thread_ready))
        .route("/api/threads/{id}/portals", get(portals::list_portals))
        .route("/api/threads/{id}/wake", post(sandbox::wake_thread))
        .route("/api/threads/{id}/pr", get(github::pr_status).post(github::create_pr).put(github::save_pr_draft))
        .route("/api/bin/ruy", get(portals::download_ruy_binary))
        .route("/portal/{id}/{port}", any(portals::proxy_root))
        .route("/portal/{id}/{port}/", any(portals::proxy_root))
        .route("/portal/{id}/{port}/{*rest}", any(portals::proxy_path))
        .route("/api/github/status", get(github_app::status))
        .route("/api/github/connect", get(github_app::connect))
        .route("/api/github/callback", get(github_app::callback))
        .route("/api/github/repositories", get(github_app::repositories))
        .route("/api/github/disconnect", post(github_app::disconnect))
        .route("/api/repos", get(github::list_repos).post(github::upsert_repo))
        .route("/api/repos/{id}", patch(github::update_repo).delete(github::delete_repo))
        .route("/api/ws/threads/{id}", get(hub::ws_thread))
        .route("/api/ws/runner", get(hub::ws_runner))
        .route("/api/runners", get(runners::list).post(runners::create))
        .route("/api/runners/{id}", delete(runners::delete))
        .route(
            "/api/providers",
            get(providers::list).post(providers::upsert),
        )
        .route("/api/providers/{id}", delete(providers::delete))
        .route("/api/usage", get(usage::summary))
        .route("/api/compute", get(usage::compute))
        .route("/llm/v1/chat/completions", post(llm_proxy::chat_completions))
        .route("/llm/v1/messages", post(llm_proxy::anthropic_messages))
        .layer(
            TraceLayer::new_for_http()
                .make_span_with(
                    tower_http::trace::DefaultMakeSpan::new().level(tracing::Level::DEBUG),
                )
                .on_response(
                    tower_http::trace::DefaultOnResponse::new().level(tracing::Level::INFO),
                )
                .on_failure(tower_http::trace::DefaultOnFailure::new().level(tracing::Level::WARN)),
        )
        .with_state(state)
}

pub async fn prepare(
    config: Config,
    ready: Option<Arc<tokio::sync::Barrier>>,
) -> anyhow::Result<Router> {
    let database_url = config
        .var("DATABASE_URL")
        .ok()
        .filter(|v| !v.is_empty())
        .ok_or_else(|| anyhow::anyhow!("DATABASE_URL is not set"))?;
    let schema = config
        .var("DATABASE_SCHEMA")
        .unwrap_or_else(|_| DEFAULT_SCHEMA.into());
    let db = connect(&database_url, &schema).await?;
    tracing::info!(schema, "code-api migrations applied");

    let app_id = config
        .var("APP_ID")
        .ok()
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| "code".into());
    let accounts = Arc::new(
        accounts::Accounts::new(
            &config.get("ACCOUNTS_URL"),
            &config.get("INTERNAL_TOKEN"),
            &app_id,
        )
        .map_err(|e| anyhow::anyhow!(e))?,
    );
    let vault = match config.var("VAULT_MASTER_KEY") {
        Ok(raw) if !raw.trim().is_empty() => vault::VaultKey::from_base64(&raw)?,
        _ => {
            tracing::warn!("VAULT_MASTER_KEY not set; using ephemeral key (dev only)");
            vault::VaultKey::ephemeral()
        }
    };
    let tokens = match config.var("RUNNER_JWT_SECRET") {
        Ok(raw) if !raw.trim().is_empty() => vault::RunnerTokens::from_secret(&raw),
        _ => {
            tracing::warn!("RUNNER_JWT_SECRET not set; using ephemeral secret (dev only)");
            vault::RunnerTokens::ephemeral()
        }
    };
    let mut platform_keys = HashMap::new();
    for (name, env_var) in [
        ("anthropic", "PLATFORM_ANTHROPIC_API_KEY"),
        ("openai", "PLATFORM_OPENAI_API_KEY"),
        ("openrouter", "PLATFORM_OPENROUTER_API_KEY"),
        ("gemini", "PLATFORM_GEMINI_API_KEY"),
        ("deepseek", "PLATFORM_DEEPSEEK_API_KEY"),
        ("xai", "PLATFORM_XAI_API_KEY"),
    ] {
        if let Ok(val) = config.var(env_var) {
            if !val.trim().is_empty() {
                platform_keys.insert(name.to_string(), val);
            }
        }
    }
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(300))
        .build()?;
    let default_sandbox_template = config
        .var("AGENT37_DEFAULT_TEMPLATE")
        .ok()
        .filter(|v| !v.trim().is_empty())
        .unwrap_or_else(|| "agent37-base".into());
    let sandbox: Option<Arc<dyn sandbox::SandboxProvider>> = config
        .var("AGENT37_API_KEY")
        .ok()
        .filter(|v| !v.trim().is_empty())
        .map(|api_key| {
            let base_url = config
                .var("AGENT37_BASE_URL")
                .ok()
                .filter(|v| !v.trim().is_empty())
                .unwrap_or_else(|| "https://api.agent37.com/v1".into());
            Arc::new(sandbox::Agent37Provider::new(
                http.clone(),
                base_url,
                api_key,
            )) as Arc<dyn sandbox::SandboxProvider>
        });
    let public_origin = config
        .var("PUBLIC_ORIGIN")
        .ok()
        .filter(|v| !v.trim().is_empty())
        .unwrap_or_else(|| "https://prefill.here/code".into());
    let idle_sleep_secs: u64 = config
        .var("IDLE_SLEEP_SECS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(300);

    let ruy_bin_path = config
        .var("RUY_BIN_PATH")
        .ok()
        .filter(|v| !v.trim().is_empty())
        .unwrap_or_else(|| "/opt/ruy-bin/ruy-linux-x86_64".into());

    let state = AppState {
        db,
        accounts,
        vault,
        tokens,
        http,
        platform_keys: Arc::new(platform_keys),
        hub: hub::ThreadHub::default(),
        sandbox,
        default_sandbox_template,
        public_origin,
        github_app: github_app::Config::from_config(&config),
        ruy_bin_path,
    };
    if let Some(barrier) = ready {
        barrier.wait().await;
    }
    sandbox::spawn_idle_reaper(state.clone(), idle_sleep_secs);
    Ok(router(state))
}

pub fn standalone() -> anyhow::Result<()> {
    dotenvy::dotenv().ok();
    let json_logs = std::env::var("LOG_FORMAT").is_ok_and(|v| v == "json");
    let filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("code_api=info,tower_http=info"));
    let lines = if json_logs {
        tracing_subscriber::fmt::layer().json().boxed()
    } else {
        tracing_subscriber::fmt::layer().boxed()
    };
    tracing_subscriber::registry()
        .with(filter)
        .with(lines)
        .init();
    tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()?
        .block_on(async {
            let config = Config::from_env();
            let bind: SocketAddr = config
                .var("BIND_ADDR")
                .unwrap_or_else(|_| "127.0.0.1:8085".into())
                .parse()?;
            let listener = tokio::net::TcpListener::bind(bind).await?;
            let app = prepare(config, None).await?;
            tracing::info!(%bind, "code-api listening");
            axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .with_graceful_shutdown(async {
                let _ = tokio::signal::ctrl_c().await;
            })
            .await?;
            Ok(())
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_schema_identifiers() {
        for ok in ["prefill_code", "code", "_c1"] {
            assert!(valid_schema(ok), "{ok}");
        }
        for bad in ["", "Code", "1code", "pg_temp", "a-b", "a\"; DROP"] {
            assert!(!valid_schema(bad), "{bad}");
        }
    }

    #[test]
    fn hashes_runner_tokens_deterministically() {
        let h1 = runners::hash_token("ruy_rk_abc");
        let h2 = runners::hash_token("ruy_rk_abc");
        let h3 = runners::hash_token("ruy_rk_xyz");
        assert_eq!(h1.len(), 32);
        assert_eq!(h1, h2);
        assert_ne!(h1, h3);
    }
}
