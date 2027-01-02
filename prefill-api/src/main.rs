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
mod service_routing;
use service_routing::*;
mod service_runtime;
use service_runtime::*;
