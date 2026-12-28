use axum::{
    body::{Body, Bytes},
    extract::{Path, State},
    http::{header, HeaderMap, Method, StatusCode, Uri},
    response::Response,
    Json,
};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::{
    accounts::{db_error, session_user},
    util::ApiError,
    AppState,
};

const OVERLAY_SCRIPT: &str = r#"<script>(function(){
if(window.__prefillPortalOverlay)return;window.__prefillPortalOverlay=true;
let active=false;
const bar=document.createElement('div');
bar.style.cssText='position:fixed;bottom:14px;right:14px;z-index:2147483647;font:12px/1.2 -apple-system,sans-serif;display:flex;gap:6px;background:#10141d;color:#e6edf3;padding:6px 10px;border:1px solid #2b3548;border-radius:999px;box-shadow:0 8px 24px rgba(0,0,0,.45)';
const btn=document.createElement('button');
btn.textContent='Annotate UI';
btn.style.cssText='background:#238636;color:#fff;border:0;border-radius:999px;padding:4px 10px;cursor:pointer;font-weight:600;font-size:11px';
btn.onclick=()=>{active=!active;btn.textContent=active?'Click any element...':'Annotate UI';btn.style.background=active?'#9e6a03':'#238636';};
bar.appendChild(btn);document.body.appendChild(bar);
function cssPath(el){
  if(!el||el.nodeType!==1)return '';
  if(el.id)return '#'+el.id;
  const cls=typeof el.className==='string'&&el.className.trim()?'.'+el.className.trim().split(/\s+/).slice(0,2).join('.'):'';
  return el.tagName.toLowerCase()+cls;
}
document.addEventListener('click',function(e){
  if(!active||bar.contains(e.target))return;
  e.preventDefault();e.stopPropagation();
  active=false;btn.textContent='Annotate UI';btn.style.background='#238636';
  const el=e.target;const sel=cssPath(el);const txt=(el.innerText||'').trim().slice(0,120);
  const note=window.prompt('Comment for ruy on '+sel+(txt?' ("'+txt+'")':'')+':');
  if(note&&note.trim()){
    window.parent.postMessage({type:'prefill-portal-comment',selector:sel,tag:el.tagName.toLowerCase(),text:txt,comment:note.trim()},'*');
  }
},true);
})();</script>"#;

/// Discovers listening ports in the thread's sandbox/runner and returns Portal URLs.
pub async fn list_portals(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(thread_id): Path<Uuid>,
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
            if let Some(port) = item.get("port").and_then(Value::as_u64) {
                portals.push(json!({
                    "port": port,
                    "url": format!("/code/portal/{thread_id}/{port}/"),
                    "upstream": preview_url,
                }));
            }
        }
    }
    if portals.is_empty() && preview_url.is_some() {
        portals.push(json!({
            "port": 3000,
            "url": format!("/code/portal/{thread_id}/3000/"),
            "upstream": preview_url,
        }));
    }

    Ok(Json(json!({
        "preview_url": preview_url,
        "portals": portals,
    })))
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
    proxy_inner(state.0, headers, method, thread_id, port, rest, uri.query(), body).await
}

async fn proxy_inner(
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
    let out_bytes = if content_type.contains("text/html") {
        inject_overlay(&raw)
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

fn inject_overlay(html_bytes: &[u8]) -> Vec<u8> {
    let html = String::from_utf8_lossy(html_bytes);
    if let Some(idx) = html.rfind("</body>") {
        let mut out = String::with_capacity(html.len() + OVERLAY_SCRIPT.len());
        out.push_str(&html[..idx]);
        out.push_str(OVERLAY_SCRIPT);
        out.push_str(&html[idx..]);
        out.into_bytes()
    } else {
        let mut out = html.into_owned();
        out.push_str(OVERLAY_SCRIPT);
        out.into_bytes()
    }
}

/// Serves the prebuilt Linux `x86_64` `ruy` binary so Agent37 sandboxes can self-bootstrap in <1s.
pub async fn download_ruy_binary(State(state): State<AppState>) -> Result<Response, ApiError> {
    let bytes = tokio::fs::read(&state.ruy_bin_path).await.map_err(|_| {
        ApiError(StatusCode::NOT_FOUND, "ruy_binary_not_found")
    })?;
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/octet-stream")
        .header(header::CACHE_CONTROL, "public, max-age=300")
        .body(Body::from(bytes))
        .map_err(|_| ApiError::SERVER)
}

#[cfg(test)]
mod tests {
    use super::inject_overlay;

    #[test]
    fn injects_visual_comment_overlay_before_body_close() {
        let html = b"<html><body><h1>Hi</h1></body></html>";
        let out = String::from_utf8(inject_overlay(html)).unwrap();
        assert!(out.contains("prefill-portal-comment"));
        assert!(out.ends_with("</body></html>"));
    }
}
