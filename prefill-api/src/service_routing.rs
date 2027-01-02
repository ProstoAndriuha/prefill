use super::*;

pub(super) fn load(path: &str) -> Result<Config> {
    Config::from_file(Path::new(path)).with_context(|| format!("loading {path}"))
}

/// Validate identities before any pool connects or migrations run.
pub(super) fn validate_services(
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
pub(super) fn internal_base(bind: SocketAddr) -> String {
    let ip = match bind.ip() {
        IpAddr::V4(ip) if ip.is_unspecified() => IpAddr::V4(Ipv4Addr::LOCALHOST),
        IpAddr::V6(ip) if ip.is_unspecified() => IpAddr::V6(Ipv6Addr::LOCALHOST),
        ip => ip,
    };
    format!("http://{}", SocketAddr::new(ip, bind.port()))
}

/// Replace the private endpoints for services in this process. Public URLs and
/// entries for products without a service remain unchanged.
pub(super) fn unified_apps(apps: &str, base: &str) -> String {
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
pub(super) async fn private_routes(request: Request, next: Next) -> Response {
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

pub(super) fn unified_router(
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
