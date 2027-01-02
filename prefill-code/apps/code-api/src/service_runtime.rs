use super::*;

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
