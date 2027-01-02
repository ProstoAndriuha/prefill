use super::*;

pub(super) fn main() -> Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()?;
    if args.len() == 1 && args[0] == "vapid-keys" {
        tasks_api::print_new_keys();
        return Ok(());
    }
    if args.len() == 2 && args[0] == "stats" {
        return runtime.block_on(accounts_api::stats(&load(&args[1])?));
    }
    anyhow::ensure!(
        args.len() == 5 || args.len() == 6,
        "usage: prefill-api accounts.env notes.env drive.env journal.env tasks.env [code.env]"
    );
    let mut accounts = load(&args[0])?;
    let mut notes = load(&args[1])?;
    let mut drive = load(&args[2])?;
    let mut journal = load(&args[3])?;
    let mut tasks = load(&args[4])?;
    let mut code = if args.len() == 6 {
        Some(load(&args[5])?)
    } else {
        None
    };
    validate_services(&accounts, &notes, &drive, &journal, &tasks, code.as_ref())?;
    let bind: SocketAddr = std::env::var("PREFILL_BIND_ADDR")
        .ok()
        .unwrap_or_else(|| {
            accounts
                .var("BIND_ADDR")
                .unwrap_or_else(|_| "127.0.0.1:8090".into())
        })
        .parse()
        .context("invalid unified BIND_ADDR")?;
    anyhow::ensure!(
        bind.port() != 0,
        "unified BIND_ADDR must have a nonzero port"
    );
    anyhow::ensure!(
        bind.ip().is_loopback() || bind.ip().is_unspecified(),
        "unified BIND_ADDR must be loopback or wildcard for private service calls"
    );
    let base = internal_base(bind);
    accounts.set("APPS", unified_apps(&accounts.get("APPS"), &base));
    for config in [&mut notes, &mut drive, &mut journal, &mut tasks] {
        config.set("ACCOUNTS_URL", format!("{base}/accounts"));
    }
    if let Some(code_cfg) = code.as_mut() {
        code_cfg.set("ACCOUNTS_URL", format!("{base}/accounts"));
    }

    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| {
        EnvFilter::new(
            "accounts_api=info,notes_api=info,journal_api=info,tasks_api=info,code_api=info,tower_http=info",
        )
    });
    let json = std::env::var("LOG_FORMAT").is_ok_and(|v| v == "json");
    let lines = if json {
        tracing_subscriber::fmt::layer().json().boxed()
    } else {
        tracing_subscriber::fmt::layer().boxed()
    };
    tracing_subscriber::registry()
        .with(filter)
        .with(lines)
        .with(sentry::integrations::tracing::ErrorLayer::new())
        .with(sentry::integrations::tracing::BreadcrumbLayer::new())
        .init();

    let services = [
        (
            "accounts",
            &accounts,
            accounts_api::reporter as fn(&Config, &str) -> _,
        ),
        ("notes", &notes, notes_api::reporter),
        ("drive", &drive, notes_api::reporter),
        ("journal", &journal, journal_api::reporter),
        ("tasks", &tasks, tasks_api::reporter),
    ];
    let (hubs, _reporters): (Vec<_>, Vec<_>) = services
        .into_iter()
        .map(|(name, config, reporter)| {
            let hub = Arc::new(Hub::new(None, Arc::new(Scope::default())));
            let guard = Hub::run(hub.clone(), || reporter(config, name));
            (hub, guard)
        })
        .unzip();

    runtime.block_on(async move {
        let listener = tokio::net::TcpListener::bind(bind).await?;
        // All migrations complete before background jobs begin calling other services.
        let count = if code.is_some() { 6 } else { 5 };
        let ready = Arc::new(tokio::sync::Barrier::new(count));
        let code_fut = async {
            match code {
                Some(cfg) => Ok(Some(code_api::prepare(cfg, Some(ready.clone())).await?)),
                None => Ok::<Option<Router>, anyhow::Error>(None),
            }
        };
        let (accounts, notes, drive, journal, tasks, code_router) = tokio::try_join!(
            accounts_api::prepare(accounts, Some(ready.clone())).bind_hub(hubs[0].clone()),
            notes_api::prepare(notes, Some(ready.clone())).bind_hub(hubs[1].clone()),
            notes_api::prepare(drive, Some(ready.clone())).bind_hub(hubs[2].clone()),
            journal_api::prepare(journal, Some(ready.clone())).bind_hub(hubs[3].clone()),
            tasks_api::prepare(tasks, Some(ready.clone())).bind_hub(hubs[4].clone()),
            code_fut,
        )?;
        tracing::info!(%bind, "unified API listening");
        axum::serve(
            listener,
            unified_router(accounts, notes, drive, journal, tasks, code_router)
                .into_make_service_with_connect_info::<SocketAddr>(),
        )
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
        Ok(())
    })
}
