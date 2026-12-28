use anyhow::{Context, Result};
use axum::{
    extract::{ConnectInfo, Request},
    http::StatusCode,
    middleware::{self, Next},
    response::{IntoResponse, Response},
    Router,
};
use prefill_service_config::Config;
use sentry::{Hub, Scope, SentryFutureExt};
use std::{
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
    path::Path,
    sync::Arc,
};
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt, EnvFilter, Layer};

fn load(path: &str) -> Result<Config> {
    Config::from_file(Path::new(path)).with_context(|| format!("loading {path}"))
}

/// Validate identities before any pool connects or migrations run.
fn validate_services(
    accounts: &Config,
    notes: &Config,
    drive: &Config,
    journal: &Config,
    tasks: &Config,
    code: Option<&Config>,
) -> Result<()> {
    let mut entries: Vec<(&str, &Config, &str)> = vec![
        ("accounts", accounts, "prefill_accounts"),
        ("notes", notes, "prefill_notes"),
        ("drive", drive, "prefill_drive"),
        ("journal", journal, "prefill_journal"),
        ("tasks", tasks, "prefill_tasks"),
    ];
    if let Some(code_cfg) = code {
        entries.push(("code", code_cfg, "prefill_code"));
    }
    for (name, config, _) in &entries {
        let id = config.get("APP_ID");
        anyhow::ensure!(
            id == *name || (*name != "drive" && id.is_empty()),
            "{name} config requires APP_ID={name}"
        );
    }
    anyhow::ensure!(
        !drive.get("DATABASE_SCHEMA").is_empty(),
        "drive config requires DATABASE_SCHEMA"
    );
    let mut schemas = std::collections::HashSet::new();
    for (name, config, default_schema) in entries {
        let schema = config
            .var("DATABASE_SCHEMA")
            .unwrap_or_else(|_| default_schema.into());
        anyhow::ensure!(
            schemas.insert(schema.clone()),
            "duplicate DATABASE_SCHEMA={schema} for {name}"
        );
    }
    Ok(())
}

/// Use the listener's loopback address for all requests between services, including
/// when the public listener binds to a wildcard address.
fn internal_base(bind: SocketAddr) -> String {
    let ip = match bind.ip() {
        IpAddr::V4(ip) if ip.is_unspecified() => IpAddr::V4(Ipv4Addr::LOCALHOST),
        IpAddr::V6(ip) if ip.is_unspecified() => IpAddr::V6(Ipv6Addr::LOCALHOST),
        ip => ip,
    };
    format!("http://{}", SocketAddr::new(ip, bind.port()))
}

/// Replace the private endpoints for services in this process. Public URLs and
/// entries for products without a service remain unchanged.
fn unified_apps(apps: &str, base: &str) -> String {
    apps.split(',')
        .map(|entry| {
            let Some((id, rest)) = entry.split_once('=') else {
                return entry.to_owned();
            };
            let name = id.trim();
            if matches!(name, "notes" | "drive" | "journal" | "tasks" | "code") {
                match rest.split_once('|') {
                    Some((public, _)) => format!("{name}={}|{base}/{name}", public.trim()),
                    None => entry.to_owned(),
                }
            } else {
                entry.to_owned()
            }
        })
        .collect::<Vec<_>>()
        .join(",")
}

/// Internal routes are available only to callers on the loopback interface.
/// Each handler additionally checks its bearer token.
async fn private_routes(request: Request, next: Next) -> Response {
    let parts: Vec<_> = request.uri().path().split('/').collect();
    let internal = parts.get(2) == Some(&"internal");
    let loopback = request
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .is_some_and(|addr| addr.0.ip().is_loopback());
    if internal && !loopback {
        return StatusCode::NOT_FOUND.into_response();
    }
    next.run(request).await
}

fn unified_router(
    accounts: Router,
    notes: Router,
    drive: Router,
    journal: Router,
    tasks: Router,
    code: Option<Router>,
) -> Router {
    let mut app = Router::new()
        .nest("/accounts", accounts)
        .nest("/notes", notes)
        .nest("/drive", drive)
        .nest("/journal", journal)
        .nest("/tasks", tasks);
    if let Some(code_router) = code {
        app = app.nest("/code", code_router);
    }
    app.layer(middleware::from_fn(private_routes))
}

fn main() -> Result<()> {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn internal_urls_use_the_listener_and_preserve_public_origins() {
        let base = internal_base("0.0.0.0:8090".parse().unwrap());
        assert_eq!(base, "http://127.0.0.1:8090");
        assert_eq!(
            internal_base("[::]:8090".parse().unwrap()),
            "http://[::1]:8090"
        );
        assert_eq!(
            unified_apps("notes=https://example.test/notes|http://old:1,docs=https://example.test/docs,drive=https://example.test/drive|http://old:2,tasks=https://example.test/tasks", &base),
            "notes=https://example.test/notes|http://127.0.0.1:8090/notes,docs=https://example.test/docs,drive=https://example.test/drive|http://127.0.0.1:8090/drive,tasks=https://example.test/tasks"
        );
    }

    #[tokio::test]
    async fn routes_are_scoped_and_internal_requires_loopback() {
        use axum::{body::Body, http::Request as HttpRequest, routing::get};
        use tower::ServiceExt;
        let service = || {
            Router::new()
                .route("/api/health", get(|| async { StatusCode::OK }))
                .route("/internal/session", get(|| async { StatusCode::OK }))
        };
        let app = unified_router(
            service(),
            service(),
            service(),
            service(),
            service(),
            Some(service()),
        );
        for name in ["accounts", "notes", "drive", "journal", "tasks", "code"] {
            let request = HttpRequest::builder()
                .uri(format!("/{name}/api/health"))
                .body(Body::empty())
                .unwrap();
            assert_eq!(
                app.clone().oneshot(request).await.unwrap().status(),
                StatusCode::OK
            );
            for (peer, expected) in [
                ("127.0.0.1:1234", StatusCode::OK),
                ("192.0.2.1:1234", StatusCode::NOT_FOUND),
            ] {
                let mut request = HttpRequest::builder()
                    .uri(format!("/{name}/internal/session"))
                    .body(Body::empty())
                    .unwrap();
                request
                    .extensions_mut()
                    .insert(ConnectInfo(peer.parse::<SocketAddr>().unwrap()));
                assert_eq!(
                    app.clone().oneshot(request).await.unwrap().status(),
                    expected
                );
            }
        }
    }
}
