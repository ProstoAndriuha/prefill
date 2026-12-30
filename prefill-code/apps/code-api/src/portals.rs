use axum::{
    body::{Body, Bytes},
    extract::{Path, State},
    http::{header, HeaderMap, Method, StatusCode, Uri},
    response::Response,
    Json,
};
use regex::Regex;
use serde_json::{json, Value};
use std::sync::LazyLock;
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
            if let Some(port) = item.get("port").and_then(Value::as_u64).filter(|&p| is_portal_port(p)) {
                portals.push(json!({
                    "port": port,
                    "url": format!("/code/portal/{thread_id}/{port}/"),
                    "upstream": preview_url,
                }));
            }
        }
    }
    Ok(Json(json!({
        "preview_url": preview_url,
        "portals": portals,
    })))
}

// Match the runner's discovery filter and reject infrastructure ports at the API boundary.
fn is_portal_port(port: u64) -> bool {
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

// Rewrite only origin-relative references. Protocol-relative URLs and explicit
// schemes must retain their original meaning.
static ROOT_ATTRIBUTE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)(\s(?:src|href|action|poster|data)\s*=\s*["'])(/[^/][^"']*|/)(["'])"#).unwrap()
});
static CSS_URL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)(url\(\s*["']?)(/[^/)"'\s][^)"'\s]*|/)(["']?\s*\))"#).unwrap()
});

// Vite and other development servers emit origin-relative module specifiers.
static MODULE_SPECIFIER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?m)(\b(?:from\s*|import\s*(?:\(\s*)?|new\s+URL\s*\(\s*)["'])(/[^/\s"'][^\s"']*)(["'])"#).unwrap()
});

fn rewrite_modules(js: &str, portal: &str) -> String {
    MODULE_SPECIFIER.replace_all(js, |c: &regex::Captures<'_>| {
        if is_portal_reference(&c[2], portal) {
            c[0].to_owned()
        } else {
            format!("{}{}{}{}", &c[1], portal, &c[2], &c[3])
        }
    }).into_owned()
}

fn is_portal_reference(path: &str, portal: &str) -> bool {
    path == portal || path.strip_prefix(portal).is_some_and(|rest| rest.starts_with('/'))
}

fn rewrite_css(css: &str, portal: &str) -> String {
    CSS_URL.replace_all(css, |c: &regex::Captures<'_>| {
        if is_portal_reference(&c[2], portal) {
            c[0].to_owned()
        } else {
            format!("{}{}{}{}", &c[1], portal, &c[2], &c[3])
        }
    }).into_owned()
}

fn rewrite_html(bytes: &[u8], portal: &str) -> Vec<u8> {
    let html = String::from_utf8_lossy(bytes);
    let html = ROOT_ATTRIBUTE.replace_all(&html, |c: &regex::Captures<'_>| {
        if is_portal_reference(&c[2], portal) {
            c[0].to_owned()
        } else {
            format!("{}{}{}{}", &c[1], portal, &c[2], &c[3])
        }
    });
    let html = rewrite_css(&html, portal);
    // Install before application scripts execute, including scripts in <head>.
    let shim = format!(r#"<script>(function(){{
const base={base};
function map(value){{
  if(typeof value!=='string')return value;
  if(value.startsWith('/')&&!value.startsWith('//')&&value!==base&&!value.startsWith(base+'/'))
    return base+value;
  return value;
}}
const fetchOriginal=window.fetch;
if(fetchOriginal)window.fetch=function(input,init){{
  if(input instanceof Request){{
    const url=new URL(input.url);
    if(url.origin===location.origin){{
      const path=map(url.pathname+url.search+url.hash);
      if(path!==url.pathname+url.search+url.hash)input=new Request(new URL(path,location.origin),input);
    }}
  }}else input=map(input);
  return fetchOriginal.call(this,input,init);
}};
const open=XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open=function(method,url,...args){{
  return open.call(this,method,map(url),...args);
}};
}})();</script>"#, base=serde_json::to_string(portal).unwrap());
    let mut out = html;
    let position = out.to_ascii_lowercase().find("<head>")
        .map(|i| i + 6)
        .or_else(|| out.to_ascii_lowercase().find("<script"))
        .unwrap_or_else(|| {
            if out.to_ascii_lowercase().starts_with("<!doctype") {
                out.find('>').map(|i| i + 1).unwrap_or(0)
            } else { 0 }
        });
    out.insert_str(position, &shim);
    inject_overlay(out.as_bytes())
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
    use super::{inject_overlay, is_portal_port, rewrite_css, rewrite_html, rewrite_modules};

    #[test]
    fn filters_infrastructure_ports() {
        assert!(is_portal_port(3000));
        assert!(!is_portal_port(5432));
        assert!(!is_portal_port(6379));
        assert!(!is_portal_port(7681));
        assert!(!is_portal_port(22022));
        assert!(!is_portal_port(80));
        assert!(!is_portal_port(65536));
    }

    #[test]
    fn rewrites_root_assets_and_installs_request_shim_before_scripts() {
        let html = br#"<html><head><script src="/assets/app.js"></script><link href="//cdn.example/a.css"></head><body><a href="/nested/page">Page</a></body></html>"#;
        let out = String::from_utf8(rewrite_html(html, "/code/portal/id/3000")).unwrap();
        assert!(out.contains(r#"src="/code/portal/id/3000/assets/app.js""#));
        assert!(out.contains(r#"href="//cdn.example/a.css""#));
        assert!(out.contains(r#"href="/code/portal/id/3000/nested/page""#));
        assert!(out.find("fetchOriginal").unwrap() < out.find("src=").unwrap());
    }

    #[test]
    fn does_not_double_prefix_existing_portal_urls() {
        let base = "/code/portal/id/3000";
        let html = String::from_utf8(rewrite_html(br#"<head><link href="/code/portal/id/3000/a.css"></head>"#, base)).unwrap();
        assert!(html.contains(r#"href="/code/portal/id/3000/a.css""#));
        assert_eq!(rewrite_css("url(/code/portal/id/3000/a)", base), "url(/code/portal/id/3000/a)");
        assert_eq!(rewrite_modules("import '/code/portal/id/3000/a'", base), "import '/code/portal/id/3000/a'");
    }

    #[test]
    fn rewrites_root_module_imports() {
        let out = rewrite_modules("import '/@vite/client'; import x from '/src/x'; import('/lazy'); import '//cdn/x';", "/portal/id/3000");
        assert!(out.contains("import '/portal/id/3000/@vite/client'"));
        assert!(out.contains("from '/portal/id/3000/src/x'"));
        assert!(out.contains("import('/portal/id/3000/lazy')"));
        assert!(out.contains("import '//cdn/x'"));
    }

    #[test]
    fn rewrites_css_root_urls_only() {
        let out = rewrite_css("a{background:url('/img/a.png')} b{background:url(//cdn/a)} c{background:url(../a)}", "/portal/id/3000");
        assert!(out.contains("url('/portal/id/3000/img/a.png')"));
        assert!(out.contains("url(//cdn/a)"));
        assert!(out.contains("url(../a)"));
    }

    #[test]
    fn injects_visual_comment_overlay_before_body_close() {
        let html = b"<html><body><h1>Hi</h1></body></html>";
        let out = String::from_utf8(inject_overlay(html)).unwrap();
        assert!(out.contains("prefill-portal-comment"));
        assert!(out.ends_with("</body></html>"));
    }
}
