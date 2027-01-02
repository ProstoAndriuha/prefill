use super::*;

pub(super) fn env_flag(config: &Config, name: &str, default: bool) -> bool {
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
