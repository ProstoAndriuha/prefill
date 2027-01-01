use super::*;

pub fn standalone() -> anyhow::Result<()> {
    dotenvy::dotenv().ok();
    // `accounts-api stats` prints sign-ups and active users, then exits.
    if std::env::args().nth(1).as_deref() == Some("stats") {
        return tokio::runtime::Builder::new_current_thread().enable_all().build()?.block_on(stats(&Config::from_env()));
    }
    // The reporter starts before the runtime so it also sees panics in worker threads.
    let reporter = observe::init(&Config::from_env(), "accounts");
    let json_logs = std::env::var("LOG_FORMAT").is_ok_and(|v| v == "json");
    let filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("accounts_api=info,tower_http=info"));
    let lines = if json_logs { tracing_subscriber::fmt::layer().json().boxed() } else { tracing_subscriber::fmt::layer().boxed() };
    // Errors become reports; warnings and info become the breadcrumbs shown with them.
    tracing_subscriber::registry().with(filter).with(lines).with(reporter.is_some().then(|| sentry::integrations::tracing::ErrorLayer::new().with_filter(tracing_subscriber::filter::LevelFilter::ERROR)))
        .with(reporter.is_some().then(sentry::integrations::tracing::BreadcrumbLayer::new)).init();
    if reporter.is_some() {
        tracing::info!("error reporting is on");
    }
    tokio::runtime::Builder::new_multi_thread().enable_all().build()?.block_on(run(Config::from_env()))
}

/// The database URL and the schema inside it that this service owns.
pub(super) fn database_config(config: &Config) -> anyhow::Result<(PgConnectOptions, String)> {
    let database_url = config.var("DATABASE_URL")
        .ok()
        .filter(|v| !v.is_empty())
        .ok_or_else(|| anyhow::anyhow!("DATABASE_URL is not set; point it at the shared Postgres"))?;
    let schema = config.var("DATABASE_SCHEMA").unwrap_or_else(|_| DEFAULT_SCHEMA.into());
    anyhow::ensure!(valid_schema(&schema), "DATABASE_SCHEMA must be a lowercase identifier, got {schema:?}");

    // Every connection resolves unqualified names in this schema only, so the
    // tables and sqlx's own `_sqlx_migrations` never land in `public` or in
    // another product's schema.
    let options = database_url
        .parse::<PgConnectOptions>()?
        .options([("search_path", schema.as_str())]);
    Ok((options, schema))
}

pub async fn stats(config: &Config) -> anyhow::Result<()> {
    let (options, _) = database_config(config)?;
    let db = PgPoolOptions::new().max_connections(1).connect_with(options).await?;
    print!("{}", activity::report(&db).await?);
    Ok(())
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
        .unwrap_or_else(|_| "127.0.0.1:8090".into()).parse()?;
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
    let secret = config.var("AUTH_SECRET").unwrap_or_default();
    anyhow::ensure!(
        secret.len() >= 32,
        "AUTH_SECRET must be set to at least 32 random characters (e.g. `openssl rand -base64 32`)"
    );
    let trust_proxy = env_flag(&config, "TRUST_PROXY", false);
    // Secure cookies are the default; turn off only for plain-http local dev.
    let cookie_secure = env_flag(&config, "COOKIE_SECURE", true);

    let require_verification = env_flag(&config, "REQUIRE_EMAIL_VERIFICATION", true);
    let mail = mail_config(&config, require_verification)?;
    let apps = internal::apps_from_config(&config)?;
    let internal_token = config.var("INTERNAL_TOKEN").unwrap_or_default();
    anyhow::ensure!(
        internal_token.len() >= 32,
        "INTERNAL_TOKEN must be set to at least 32 random characters, the same value every product service uses"
    );
    let cookie_domain = config.var("COOKIE_DOMAIN").unwrap_or_default().trim().trim_start_matches('.').to_owned();
    anyhow::ensure!(
        cookie_domain.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-'),
        "COOKIE_DOMAIN must be a plain domain like prefill.here"
    );

    let (options, schema) = database_config(&config)?;
    let db = PgPoolOptions::new()
        .max_connections(5)
        .acquire_timeout(Duration::from_secs(5))
        .connect_with(options)
        .await?;
    ensure_schema(&db, &schema).await?;
    sqlx::migrate!("./migrations").run(&db).await?;
    tracing::info!(schema, "migrations applied");

    let state = AppState {
        db,
        limits: Arc::new(Limits::new()),
        trust_proxy,
        cookie_secure,
        cookie_domain: cookie_domain.into(),
        secret: secret.into_bytes().into(),
        dummy_auth: Arc::new(auth::make_dummy_auth()),
        require_verification,
        mail: Arc::new(mail),
        apps: apps.into(),
        internal_token: internal_token.into(),
        http: reqwest::Client::builder().timeout(Duration::from_secs(20)).build()?,
        billing: billing::Billing::from_config(&config)?.map(Arc::new),
    };
    if let Some(barrier) = ready {
        barrier.wait().await;
    }
    {
        let db = state.db.clone();
        prefill_service_config::spawn(async move {
            let mut tick = tokio::time::interval(Duration::from_secs(6 * 60 * 60));
            loop {
                tick.tick().await;
                if let Err(e) = billing::prune_events(&db).await {
                    tracing::error!(error = %e, "pruning old webhook deliveries failed");
                }
                if let Err(e) = activity::prune(&db).await {
                    tracing::error!(error = %e, "pruning old activity failed");
                }
                if let Err(e) = internal::prune_usage_ops(&db).await {
                    tracing::error!(error = %e, "pruning old usage retry ids failed");
                }
            }
        });
    }
    if require_verification {
        let db = state.db.clone();
        prefill_service_config::spawn(async move {
            let mut tick = tokio::time::interval(Duration::from_secs(60 * 60));
            loop {
                tick.tick().await;
                match auth::delete_stale_unverified(&db).await {
                    Ok(0) => {}
                    Ok(n) => tracing::info!(deleted = n, "removed unverified accounts older than 7 days"),
                    Err(e) => tracing::error!(error = %e, "unverified account cleanup failed"),
                }
            }
        });
    }
    if state.billing.is_some() {
        let state = state.clone();
        prefill_service_config::spawn(async move {
            let mut tick = tokio::time::interval(Duration::from_secs(30));
            loop {
                tick.tick().await;
                if let Some(billing) = state.billing.as_ref() {
                    if let Err(e) = billing::deliver_overage(&state.db, billing).await {
                        tracing::error!(error = %e, "delivering compute overage failed");
                    }
                }
            }
        });
    }
    // Only where there are plans to end and a way to warn people first.
    if state.billing.is_some() && require_verification {
        let state = state.clone();
        prefill_service_config::spawn(async move {
            let mut tick = tokio::time::interval(Duration::from_secs(60 * 60));
            loop {
                tick.tick().await;
                if let Err(e) = lapse::sweep(&state, chrono::Utc::now()).await {
                    tracing::error!(error = %e, "handling ended plans failed");
                }
            }
        });
    }
    Ok(router(state).layer(axum::Extension(sentry::Hub::current())))
}
