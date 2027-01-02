use super::*;

/// Header a product uses to pass the session token it read from the cookie.
pub const SESSION_HEADER: &str = "x-prefill-session";

#[derive(Clone, Debug, PartialEq)]
pub struct App {
    pub id: String,
    /// Public address, for links in emails. No trailing slash.
    pub url: String,
    /// Where its service listens inside the network, for purges. None if it keeps no data.
    pub internal: Option<String>,
}

/// `APPS` lists the products, one per entry, separated by commas:
/// `id=https://public.address` or `id=https://public.address|http://service:8080`.
/// e.g. `notes=https://notes.prefill.here|http://notes-api:8080,journal=https://journal.prefill.here|http://journal-api:8080`
pub fn parse_apps(text: &str) -> anyhow::Result<Vec<App>> {
    let mut apps = Vec::new();
    for entry in text.split(',').map(str::trim).filter(|e| !e.is_empty()) {
        let (id, rest) = entry.split_once('=').ok_or_else(|| anyhow::anyhow!("APPS entry {entry:?} needs id=address"))?;
        let (url, internal) = match rest.split_once('|') {
            Some((u, i)) => (u, Some(i.trim().trim_end_matches('/').to_owned())),
            None => (rest, None),
        };
        let url = url.trim().trim_end_matches('/').to_owned();
        anyhow::ensure!(!id.trim().is_empty(), "APPS entry {entry:?} has no id");
        anyhow::ensure!(url.starts_with("https://") || url.starts_with("http://"), "APPS address for {id} must start with http:// or https://");
        if let Some(i) = &internal {
            anyhow::ensure!(i.starts_with("http://") || i.starts_with("https://"), "APPS service address for {id} must start with http:// or https://");
        }
        apps.push(App { id: id.trim().to_owned(), url, internal });
    }
    anyhow::ensure!(!apps.is_empty(), "APPS must name at least one product, e.g. notes=https://notes.prefill.here|http://notes-api:8080");
    Ok(apps)
}

pub fn apps_from_config(config: &prefill_service_config::Config) -> anyhow::Result<Vec<App>> {
    parse_apps(&config.var("APPS").unwrap_or_default())
}

/// The product a request came from, so emails and billing redirects link back to the app the
/// person is using. Every app can share one origin (e.g. https://prefill.here/notes); the app
/// sends `X-Prefill-App: notes` (and the reverse proxy may set it too). Without that header,
/// match the `Origin` against an app served at that origin; otherwise fall back to the first.
pub fn app_url<'a>(state: &'a AppState, headers: &HeaderMap) -> &'a str {
    let requested = headers.get("x-prefill-app").and_then(|v| v.to_str().ok());
    let origin = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok()).unwrap_or("");
    select_app_url(&state.apps, requested, origin)
}

pub(super) fn select_app_url<'a>(apps: &'a [App], requested: Option<&str>, origin: &str) -> &'a str {
    if let Some(id) = requested {
        if let Some(app) = apps.iter().find(|a| a.id == id) {
            return app.url.as_str();
        }
    }
    apps.iter().find(|a| a.url == origin).unwrap_or(&apps[0]).url.as_str()
}

pub(super) fn allowed(state: &AppState, headers: &HeaderMap) -> bool {
    headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .is_some_and(|t| ct_eq(t.as_bytes(), state.internal_token.as_bytes()))
}

#[derive(Serialize)]
pub struct SessionUser {
    pub(super) id: Uuid,
    pub(super) email: String,
    pub(super) email_verified: bool,
    /// The person's plan, which covers every prefill app.
    pub(super) plan: PlanOut,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct PlanOut {
    pub(super) id: String,
    pub(super) name: String,
    /// True on the paid plan.
    pub(super) paid: bool,
    pub(super) storage_limit_bytes: i64,
    /// Across every app.
    pub(super) storage_used_bytes: i64,
    pub(super) compute_hours_monthly: i64,
    pub(super) compute_cycle_start: String,
    pub(super) compute_cycle_end: String,
    pub(super) compute_overage_active: bool,
    pub(super) compute_overage_cap_cents: i64,
}

/// Fresh entitlement lookup for trusted resource schedulers.
pub async fn plan(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Path(id): axum::extract::Path<Uuid>,
) -> Result<Json<PlanOut>, ApiError> {
    if !allowed(&state, &headers) {
        return Err(ApiError(StatusCode::FORBIDDEN, "forbidden"));
    }
    let u = auth::load_user(&state.db, id).await?;
    let (start, end) = crate::compute_cycle::bounds(u.plan_id != "free", u.compute_cycle_anchor_at, chrono::Utc::now());
    Ok(Json(PlanOut {
        paid: u.plan_id != "free",
        id: u.plan_id,
        name: u.plan_name,
        storage_limit_bytes: u.storage_limit_bytes,
        storage_used_bytes: u.storage_used_bytes,
        compute_hours_monthly: u.compute_hours_monthly,
        compute_cycle_start: start.to_rfc3339(),
        compute_cycle_end: end.to_rfc3339(),
        compute_overage_active: u.compute_overage_active && state.billing.as_ref().is_some_and(|b| b.overage_enabled()),
        compute_overage_cap_cents: u.compute_overage_cap_cents,
    }))
}

/// Who a session token belongs to. 401 when the session is gone or expired.
pub async fn session(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<SessionUser>, ApiError> {
    if !allowed(&state, &headers) {
        return Err(ApiError(StatusCode::FORBIDDEN, "forbidden"));
    }
    let token = headers
        .get(SESSION_HEADER)
        .and_then(|v| v.to_str().ok())
        .filter(|t| !t.is_empty() && t.len() <= 128)
        .ok_or(ApiError(StatusCode::UNAUTHORIZED, "unauthorized"))?;
    let u = auth::user_for_token(&state, token).await?;
    let (start, end) = crate::compute_cycle::bounds(u.plan_id != "free", u.compute_cycle_anchor_at, chrono::Utc::now());
    Ok(Json(SessionUser {
        id: u.id,
        email: u.email,
        email_verified: u.email_verified_at.is_some(),
        plan: PlanOut {
            paid: u.plan_id != "free",
            id: u.plan_id,
            name: u.plan_name,
            storage_limit_bytes: u.storage_limit_bytes,
            storage_used_bytes: u.storage_used_bytes,
            compute_hours_monthly: u.compute_hours_monthly,
            compute_cycle_start: start.to_rfc3339(),
            compute_cycle_end: end.to_rfc3339(),
            compute_overage_active: u.compute_overage_active && state.billing.as_ref().is_some_and(|b| b.overage_enabled()),
            compute_overage_cap_cents: u.compute_overage_cap_cents,
        },
    }))
}
