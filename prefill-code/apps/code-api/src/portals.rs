use axum::{
    body::{Body, Bytes},
    extract::{Path, Query, State},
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

// Rewrite only origin-relative references. Protocol-relative URLs and explicit
// schemes must retain their original meaning.
pub(self) static ROOT_ATTRIBUTE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)(\s(?:src|href|action|poster|data)\s*=\s*["'])(/[^/][^"']*|/)(["'])"#).unwrap()
});
pub(self) static CSS_URL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)(url\(\s*["']?)(/[^/)"'\s][^)"'\s]*|/)(["']?\s*\))"#).unwrap()
});

// Vite and other development servers emit origin-relative module specifiers.
pub(self) static MODULE_SPECIFIER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?m)(\b(?:from\s*|import\s*(?:\(\s*)?|new\s+URL\s*\(\s*)["'])(/[^/\s"'][^\s"']*)(["'])"#).unwrap()
});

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
        assert!(out.contains("prefill-portal-"));
        assert!(out.ends_with("</body></html>"));
    }
}
mod proxy;
pub use proxy::*;
mod rewriting;
use rewriting::*;
mod runtime;
pub use runtime::*;
