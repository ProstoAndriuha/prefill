use super::*;

pub(super) const OVERLAY_SCRIPT: &str = include_str!("../portal_bridge.js");

#[derive(serde::Deserialize)]
pub struct PortalQuery {
    pub(super) scripts: Option<bool>,
}

/// Discovers listening ports in the thread's sandbox/runner and returns Portal URLs.
pub async fn list_portals(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(thread_id): Path<Uuid>,
    Query(query): Query<PortalQuery>,
) -> Result<Json<Value>, ApiError> {
    let user = session_user(&state, &headers).await?;
    let preview_url: Option<String> =
        sqlx::query_scalar("SELECT preview_url FROM threads WHERE id = $1 AND user_id = $2")
            .bind(thread_id)
            .bind(user.id)
            .fetch_optional(&state.db)
            .await
            .map_err(db_error)?
            .ok_or(ApiError::NOT_FOUND)?;

    let ports = state
        .hub
        .call_rpc(thread_id, "ports.list", json!({}))
        .await
        .unwrap_or_else(|_| json!([]));

    let mut portals = Vec::new();
    if let Some(arr) = ports.as_array() {
        for item in arr {
            if let Some(port) = item.get("port").and_then(Value::as_u64).filter(|&p| is_portal_port(p)) {
                portals.push(json!({
                    "port": port,
                    "url": format!("/code/portal/{thread_id}/{port}/"),
                    "upstream": preview_url,
                    "health": item.get("health").and_then(Value::as_str).unwrap_or("unknown"),
                    "service_type": item.get("service_type").and_then(Value::as_str).unwrap_or("web"),
                }));
            }
        }
    }
    let scripts = if query.scripts.unwrap_or(true) {
        Some(state.hub.call_rpc(thread_id, "preview.scripts", json!({})).await.unwrap_or_else(|_| json!([])))
    } else { None };
    Ok(Json(json!({
        "scripts": scripts,
        "preview_url": preview_url,
        "portals": portals,
    })))
}

// Match the runner's discovery filter and reject infrastructure ports at the API boundary.
pub(super) fn is_portal_port(port: u64) -> bool {
    (1024..=65535).contains(&port) && !matches!(port, 5432 | 6379 | 7681 | 22022)
}

/// Auth-gated Portal reverse proxy root (`ANY /code/portal/{id}/{port}`).
pub async fn proxy_root(
    state: State<AppState>,
    headers: HeaderMap,
    method: Method,
    uri: Uri,
    Path((thread_id, port)): Path<(Uuid, u16)>,
    body: Bytes,
) -> Result<Response, ApiError> {
    proxy_inner(state.0, headers, method, thread_id, port, String::new(), uri.query(), body).await
}

/// Auth-gated Portal reverse proxy (`ANY /code/portal/{id}/{port}/{*rest}`).
pub async fn proxy_path(
    state: State<AppState>,
    headers: HeaderMap,
    method: Method,
    uri: Uri,
    Path((thread_id, port, rest)): Path<(Uuid, u16, String)>,
    body: Bytes,
) -> Result<Response, ApiError> {
    // Axum decodes Path parameters. Preserve the original escaped path when forwarding.
    let _ = rest;
    let marker = format!("/portal/{thread_id}/{port}/");
    let Some((_, raw_rest)) = uri.path().split_once(&marker) else {
        return Err(ApiError::NOT_FOUND);
    };
    proxy_inner(state.0, headers, method, thread_id, port, raw_rest.to_owned(), uri.query(), body).await
}

pub(super) async fn proxy_inner(
    state: AppState,
    headers: HeaderMap,
    method: Method,
    thread_id: Uuid,
    port: u16,
    rest: String,
    query: Option<&str>,
    body: Bytes,
) -> Result<Response, ApiError> {
    let user = session_user(&state, &headers).await?;
    if !is_portal_port(u64::from(port)) {
        return Err(ApiError::NOT_FOUND);
    }
    let row: Option<(Option<String>, Option<String>)> = sqlx::query_as(
        "SELECT sandbox_id, preview_url FROM threads WHERE id = $1 AND user_id = $2",
    )
    .bind(thread_id)
    .bind(user.id)
    .fetch_optional(&state.db)
    .await
    .map_err(db_error)?;
    let Some((sandbox_id, preview_url)) = row else {
        return Err(ApiError::NOT_FOUND);
    };

    let signed_base = if let (Some(sid), Some(provider)) = (sandbox_id.as_deref(), state.sandbox.as_ref()) {
        provider.signed_url(sid, port).await.ok().flatten()
    } else {
        None
    };

    let Some(base) = signed_base.or(preview_url).filter(|u| !u.trim().is_empty()) else {
        return Err(ApiError(StatusCode::NOT_FOUND, "portal_unavailable"));
    };

    let mut target = if rest.trim_start_matches('/').is_empty() {
        base
    } else if let Some((prefix, query)) = base.split_once('?') {
        format!(
            "{}/{}?{query}",
            prefix.trim_end_matches('/'),
            rest.trim_start_matches('/')
        )
    } else {
        format!(
            "{}/{}",
            base.trim_end_matches('/'),
            rest.trim_start_matches('/')
        )
    };
    if let Some(query) = query.filter(|q| !q.is_empty()) {
        target.push(if target.contains('?') { '&' } else { '?' });
        target.push_str(query);
    }
    let mut req = state.http.request(method, &target).body(body);
    if let Some(ct) = headers.get(header::CONTENT_TYPE) {
        req = req.header(header::CONTENT_TYPE, ct);
    }
    req = req.header("X-Agent37-Port", port.to_string());

    let resp = req.send().await.map_err(|e| {
        tracing::warn!(error = %e, target = %target, "portal proxy request failed");
        ApiError(StatusCode::BAD_GATEWAY, "portal_upstream_error")
    })?;

    let status = StatusCode::from_u16(resp.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let content_type = resp
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();

    let raw = resp.bytes().await.map_err(|_| ApiError::SERVER)?;
    let portal = format!("/code/portal/{thread_id}/{port}");
    let out_bytes = if content_type.contains("text/html") {
        rewrite_html(&raw, &portal)
    } else if content_type.contains("text/css") {
        rewrite_css(&String::from_utf8_lossy(&raw), &portal).into_bytes()
    } else if content_type.contains("javascript") || content_type.contains("ecmascript") {
        rewrite_modules(&String::from_utf8_lossy(&raw), &portal).into_bytes()
    } else {
        raw.to_vec()
    };

    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
        .header("X-Frame-Options", "SAMEORIGIN")
        .body(Body::from(out_bytes))
        .map_err(|_| ApiError::SERVER)
}
